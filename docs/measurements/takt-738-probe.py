"""Воспроизводимые пробы контрактов текущей базы; не проверка будущей семантики."""

from pathlib import Path
import json
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
COMPILER = ROOT / "target/precheck/debug/taktc"
PREFIX = "var data: [u8; 3] := {2, 4, 6};\nvar i: u8 := 7;\nout probe: u8 at 0x100;\n"
TARGETS = ("c", "c-hal", "rust", "st", "st-at", "sv", "sv-mmio")


def main():
    with tempfile.TemporaryDirectory(prefix="takt-738-") as folder:
        root = Path(folder)

        def compile_case(label, source, target, flags=()):
            case = root / label / target
            case.mkdir(parents=True)
            path = case / "contract.takt"
            path.write_text(source, encoding="utf-8")
            out = case / "out"
            run = subprocess.run(
                [str(COMPILER), "compile", "-t", target, *flags, str(path), "-o", str(out) + "/"],
                text=True, capture_output=True, check=False,
            )
            generated = "\n".join(p.read_text() for p in out.rglob("*") if p.is_file()) if out.exists() else ""
            generated = generated.lower().replace("boundsfault", "bounds_fault")
            diagnostics = run.stdout + run.stderr
            print(f"{label}/{target}: exit={run.returncode}; bounds_fault={'bounds_fault' in generated}; ST-022={'ST-022' in diagnostics}")
            return run.returncode, generated, diagnostics

        assignment = PREFIX + "start Run { always { probe := data[i]; } ref Run; }\n"
        for target in TARGETS:
            code, text, diag = compile_case("default", assignment, target)
            assert code == 0 and "bounds_fault" not in text, diag
            code, text, diag = compile_case("bounds", assignment, target, ("--bounds-check",))
            if target in ("c-hal", "st-at"):
                assert code != 0 and "SE-052" in diag, diag
            else:
                assert code == 0 and "bounds_fault" in text, diag

        # Контроль границы прохода: условие if обходится иначе, чем присваивание.
        source = PREFIX + "start Run { always { if data[i] = 6 { probe := 1; } } ref Run; }\n"
        code, text, diag = compile_case("condition-gap", source, "c", ("--bounds-check",))
        assert code == 0 and "bounds_fault" not in text, diag

        for literal in ("4294967296ms", "250us"):
            source = f"var d: duration := {literal}; out result: duration at 0x100; start Run {{ always {{ result := d; }} ref Run; }}\n"
            code, _, diag = compile_case("initializer-gap-" + literal, source, "st")
            assert code == 0 and "SE-064" not in diag and "SE-063" not in diag, diag

        source = "var d: duration := 4294967295ms; start Run { always { d := d + 1ms; } ref Run; }\n"
        code, text, diag = compile_case("duration-runtime-gap", source, "rust")
        assert code == 0 and "self.d += 1" in text and "d: u32" in text, diag
        model = root / "duration-runtime-gap/rust/contract.takt"
        state = root / "duration-state.json"
        run = subprocess.run(
            [str(COMPILER.with_name("takt-sim")), str(model), "-n", "1", "--save-state", str(state)],
            text=True, capture_output=True, check=False,
        )
        assert run.returncode == 0, run.stderr
        assert json.loads(state.read_text())["variables"]["d"] == 4294967296000000
        print("duration-runtime-gap/sim: exit=0; d=4294967296ms (выше нормы значения)")

        guards = "var level: u8 := 0; invariant Safe = level < 3; start Run { : [Guard] level < 3; ref Run; }\n"
        for target in TARGETS:
            code, text, diag = compile_case("guard", guards, target)
            assert code == 0, diag
            if target in ("st", "st-at"):
                assert "ST-022" in diag and "assert" not in text.lower()
            else:
                assert "assert" in text

        for label, literal, expected in (
            ("duration-max", "4294967295ms", None),
            ("duration-over", "4294967296ms", "SE-064"),
            ("duration-fraction", "250us", "SE-063"),
        ):
            source = f"out result: duration at 0x100; start Run {{ always {{ result := {literal}; }} ref Run; }}\n"
            for target in TARGETS:
                code, _, diag = compile_case(label, source, target)
                assert (code == 0) if expected is None else (code != 0 and expected in diag), diag
        print("Все пробы совпали с описанными контрактами и ограничениями.")


if __name__ == "__main__":
    main()
