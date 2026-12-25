import SwiftUI
import WebKit

@main
struct SpeedTestApp: App {
    var body: some Scene {
        WindowGroup { TestView() }
    }
}

@MainActor
final class Test: ObservableObject {
    enum Stage { case ready, native, browser, done }
    @Published var stage = Stage.ready
    @Published var report = ""

    func start() {
        // A sleeping screen would slow the phone down.
        UIApplication.shared.isIdleTimerDisabled = true
        stage = .native
        report = Self.device() + "\n"
        Thread.detachNewThread {
            let context = Unmanaged.passUnretained(self).toOpaque()
            custom_effects_run({ text, context in
                let test = Unmanaged<Test>.fromOpaque(context!).takeUnretainedValue()
                let line = String(cString: text!)
                DispatchQueue.main.async { test.report += line + "\n" }
            }, context)
            DispatchQueue.main.async { self.stage = .browser }
        }
    }

    func finish(_ browser: String) {
        report += "\n" + browser + "\nHeat after the test: \(Self.heat())\n"
        stage = .done
        UIApplication.shared.isIdleTimerDisabled = false
        // For a start from the command line.
        print(report)
    }

    static func device() -> String {
        var system = utsname()
        uname(&system)
        let model = withUnsafeBytes(of: &system.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
        let saving = ProcessInfo.processInfo.isLowPowerModeEnabled ? "on" : "off"
        return "\(model), iOS \(UIDevice.current.systemVersion)\nLow Power Mode \(saving), heat \(heat())"
    }

    static func heat() -> String {
        switch ProcessInfo.processInfo.thermalState {
        case .nominal: "normal"
        case .fair: "fair"
        case .serious: "serious"
        case .critical: "critical"
        @unknown default: "unknown"
        }
    }
}

struct TestView: View {
    @StateObject private var test = Test()

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            switch test.stage {
            case .ready:
                Text("Close other apps, turn Low Power Mode off and leave the phone alone for about a minute.")
                Button("Start", action: test.start).buttonStyle(.borderedProminent)
            case .native, .browser:
                ProgressView(test.stage == .native ? "Measuring the engine…" : "Measuring the browser…")
            case .done:
                ShareLink("Share the result", item: test.report).buttonStyle(.borderedProminent)
            }
            ScrollView {
                Text(test.report)
                    .font(.system(size: 11, design: .monospaced))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
            }
            if test.stage == .browser {
                BrowserTest(finish: test.finish).frame(height: 160)
            }
        }
        .padding()
        .task {
            if CommandLine.arguments.contains("--start") { test.start() }
        }
    }
}

/// The page of the browser test. A web view may translate WASM to machine code, an app may not.
struct BrowserTest: UIViewRepresentable {
    let finish: (String) -> Void

    final class Receiver: NSObject, WKScriptMessageHandler {
        let finish: (String) -> Void
        init(finish: @escaping (String) -> Void) { self.finish = finish }

        func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) {
            finish(message.body as? String ?? "The browser test sent no text.")
        }
    }

    func makeUIView(context _: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.userContentController.add(Receiver(finish: finish), name: "result")
        let view = WKWebView(frame: .zero, configuration: configuration)
        let page = Bundle.main.url(forResource: "speed-test", withExtension: "html")!
        view.loadFileURL(URL(string: page.absoluteString + "#auto")!, allowingReadAccessTo: page)
        return view
    }

    func updateUIView(_: WKWebView, context _: Context) {}
}
