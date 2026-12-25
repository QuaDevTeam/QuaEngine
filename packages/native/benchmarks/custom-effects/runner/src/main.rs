use std::io::Write;

fn main() {
    custom_effects_runner::run(|line| {
        println!("{line}");
        let _ = std::io::stdout().flush();
    });
}
