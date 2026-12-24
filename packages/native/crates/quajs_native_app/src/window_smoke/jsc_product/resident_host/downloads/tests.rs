use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::sync::mpsc;
use std::time::Instant;

use super::*;

struct Server {
    origin: String,
    /// Lets the response to `/slow` send its second half.
    resume: mpsc::Sender<()>,
}

fn serve() -> Server {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let (resume, resumed) = mpsc::channel();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let mut request = String::new();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            reader.read_line(&mut request).unwrap();
            let mut header = String::new();
            while reader.read_line(&mut header).unwrap() > 2 {
                header.clear();
            }
            let path = request.split(' ').nth(1).unwrap().to_string();
            let (status, extra, length, body) = match path.as_str() {
                "/event.qpk" => ("200 OK", "", 7, "package"),
                "/slow" => ("200 OK", "", 8, "half"),
                "/short" => ("200 OK", "", 99, "too little"),
                "/huge" => ("200 OK", "", MAX_PACKAGE_BYTES + 1, ""),
                "/moved" => ("302 Found", "Location: /event.qpk\r\n", 0, ""),
                _ => ("404 Not Found", "", 0, ""),
            };
            write!(
                stream,
                "HTTP/1.1 {status}\r\n{extra}Content-Length: {length}\r\nConnection: close\r\n\r\n{body}"
            )
            .unwrap();
            if path == "/slow" {
                stream.flush().unwrap();
                resumed.recv().unwrap();
                let _ = stream.write_all(b"done");
            }
        }
    });
    Server { origin, resume }
}

struct Folder(PathBuf);

impl Folder {
    fn new(name: &str) -> Self {
        let path =
            std::env::temp_dir().join(format!("qua-downloads-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        Self(path)
    }

    fn names(&self) -> Vec<String> {
        files(&self.0)
            .map(|path| path.file_name().unwrap().to_str().unwrap().into())
            .collect()
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn wait_until(
    downloads: &mut Downloads,
    id: u32,
    ready: fn(&Progress) -> bool,
) -> Result<Progress, String> {
    let start = Instant::now();
    loop {
        let progress = downloads.poll(id)?;
        if ready(&progress) {
            return Ok(progress);
        }
        assert!(start.elapsed() < Duration::from_secs(20), "download hangs");
        std::thread::sleep(Duration::from_millis(5));
    }
}

fn finish(downloads: &mut Downloads, url: &str) -> Result<u32, String> {
    let id = downloads.start(url.into())?;
    wait_until(downloads, id, |progress| progress.done).map(|_| id)
}

#[test]
fn accepts_https_and_loopback_origins_only() {
    for (url, expected) in [
        (
            "https://CDN.example.com/a.qpk?v=1",
            "https://cdn.example.com",
        ),
        ("https://cdn.example.com:443/", "https://cdn.example.com"),
        (
            "https://cdn.example.com:8443/",
            "https://cdn.example.com:8443",
        ),
        ("http://127.0.0.1:80/a", "http://127.0.0.1"),
        ("http://localhost:5173/a", "http://localhost:5173"),
    ] {
        assert_eq!(origin(url).as_deref(), Ok(expected));
    }
    for url in [
        "http://cdn.example.com/a.qpk",
        "http://localhost.example.com/a",
        "https://cdn.example.com@other.example/a",
        "file:///a.qpk",
        "ftp://cdn.example.com/a",
        "event.qpk",
        "/event.qpk",
        "",
    ] {
        assert!(origin(url).is_err(), "{url}");
    }
}

#[test]
fn keeps_a_verified_package_for_the_next_start() {
    let server = serve();
    let folder = Folder::new("keep");
    let url = format!("{}/event.qpk", server.origin);
    let hash = hash_bytes_hex(b"package", "sha256").unwrap();
    let start = || Downloads::new(vec![server.origin.clone()], folder.0.clone());
    let mut downloads = start();
    let id = finish(&mut downloads, &url).unwrap();
    let progress = downloads.poll(id).unwrap();
    assert_eq!((progress.loaded, progress.total), (7, 7));
    assert_eq!(downloads.take(id, true).unwrap(), b"package");
    assert!(downloads.take(id, true).is_err());

    // Nothing counts as downloaded until the app has verified it.
    assert_eq!(downloads.read(&url), None);
    downloads.keep(&"0".repeat(64));
    assert_eq!(start().read(&url), None);
    assert!(folder.names().is_empty());

    let id = finish(&mut downloads, &url).unwrap();
    downloads.take(id, true).unwrap();
    let old = format!("{}-{}.qpk", url_key(&url), "1".repeat(64));
    fs::write(folder.0.join(&old), "older version").unwrap();
    downloads.keep(&hash);
    assert_eq!(folder.names(), [format!("{}-{hash}.qpk", url_key(&url))]);
    let restarted = start();
    assert_eq!(restarted.read(&url).as_deref(), Some(&b"package"[..]));
    assert_eq!(restarted.read(&format!("{url}?v=2")), None);

    // A damaged file is dropped, so the package can be downloaded again.
    fs::write(folder.0.join(&folder.names()[0]), "damaged").unwrap();
    assert_eq!(restarted.read(&url), None);
    assert!(folder.names().is_empty());

    let id = finish(&mut downloads, &url).unwrap();
    downloads.take(id, true).unwrap();
    downloads.keep(&hash);
    downloads.remove(&url);
    assert_eq!(downloads.read(&url), None);
}

#[test]
fn failed_and_cancelled_downloads_leave_nothing_behind() {
    let server = serve();
    let folder = Folder::new("failures");
    let mut downloads = Downloads::new(vec![server.origin.clone()], folder.0.clone());
    let other = downloads.start("https://elsewhere.example/a.qpk".into());
    assert!(other.unwrap_err().contains("downloadOrigins"));
    for (path, reason) in [
        ("/missing", "404"),
        ("/moved", "302"),
        ("/huge", "1 GiB"),
        ("/short", "failed"),
    ] {
        let error = finish(&mut downloads, &format!("{}{path}", server.origin)).unwrap_err();
        assert!(error.contains(reason), "{path}: {error}");
    }
    assert!(folder.names().is_empty());

    let id = downloads.start(format!("{}/slow", server.origin)).unwrap();
    let progress = wait_until(&mut downloads, id, |progress| progress.loaded > 0).unwrap();
    assert_eq!((progress.loaded, progress.total), (4, 8));
    assert!(downloads.take(id, true).is_err());
    downloads.cancel(id);
    assert!(downloads.poll(id).is_err());
    server.resume.send(()).unwrap();
    let start = Instant::now();
    while !folder.names().is_empty() {
        assert!(start.elapsed() < Duration::from_secs(20), "file remains");
        std::thread::sleep(Duration::from_millis(5));
    }

    // Data the game reads itself, such as a package index, is never stored.
    let id = finish(&mut downloads, &format!("{}/event.qpk", server.origin)).unwrap();
    assert_eq!(downloads.take(id, false).unwrap(), b"package");
    assert!(folder.names().is_empty());
}
