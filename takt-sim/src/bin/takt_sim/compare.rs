//! CLI сверки одного сценария с выбранными целями.
use clap::Parser;
use std::path::PathBuf;
use std::process::ExitCode;
use takt_lang::{diagnostics::lang::keys, msg};

#[derive(Parser)]
#[command(
    name = "takt-sim compare-scenario",
    about = msg!(keys::SCENARIO_COMPARE_ABOUT)
)]
struct Args {
    #[arg(long, help = msg!(keys::CLI_SIM_ARG_LANG))]
    lang: Option<String>,
    model: PathBuf,
    #[arg(short = 's', long = "sim-file")]
    scenario: PathBuf,
    #[arg(long = "target", required = true, value_delimiter = ',')]
    targets: Vec<String>,
    #[arg(short = 'o', long = "output")]
    output: PathBuf,
    #[arg(short = 'I', long = "include")]
    includes: Vec<String>,
    #[arg(long="tick-hz",value_parser=clap::value_parser!(u64).range(1..))]
    tick_hz: Option<u64>,
}

pub(super) fn dispatch(args: &[std::ffi::OsString]) -> Option<ExitCode> {
    if args.get(1)?.to_str()? != "compare-scenario" {
        return None;
    }
    let args = Args::parse_from(
        std::iter::once("takt-sim compare-scenario".into()).chain(args[2..].iter().cloned()),
    );
    let request = takt_sim::scenario_compare::Request {
        model: args.model,
        scenario: args.scenario,
        output: args.output,
        targets: args.targets,
        includes: args.includes,
        tick_hz: args.tick_hz,
    };
    Some(match takt_sim::scenario_compare::compare(&request) {
        Ok(true) => {
            println!(
                "{}",
                msg!(
                    keys::SCENARIO_COMPARE_MATCHED,
                    path = request.output.join("report.json").display()
                )
            );
            ExitCode::SUCCESS
        }
        Ok(false) => {
            eprintln!(
                "{}",
                msg!(
                    keys::SCENARIO_COMPARE_FAILED,
                    path = request.output.join("report.json").display()
                )
            );
            if let Ok(report) = std::fs::read_to_string(request.output.join("report.json")) {
                eprintln!("{report}");
            }
            ExitCode::FAILURE
        }
        Err(error) => {
            eprintln!("{}", msg!(keys::SCENARIO_COMPARE_ERROR, error = error));
            ExitCode::FAILURE
        }
    })
}
