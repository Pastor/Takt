"""TAKT-735: воспроизводимый срез SV/SV-MMIO проверок scripts/precheck.sh.

Сначала собрать taktc с --all-features. Без --update проверка не меняет дерево.
Тестбенчи исполняются во временных каталогах, включая запись VCD.
"""
import argparse
import os
from pathlib import Path
import shlex
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
TAKTC = ROOT / "target/precheck/debug/taktc"
ENV = dict(os.environ, MAKEFLAGS="-j2")


def run(args, cwd=ROOT):
    result = subprocess.run(args, cwd=cwd, env=ENV, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(f"{args}: exit {result.returncode}\n{result.stdout}\n{result.stderr}")
    return result.stdout


def check(target, name, update):
    source = ROOT / "examples" / f"{name}.takt"
    flags = shlex.split(run(["sh", str(ROOT / "scripts/example-flags.sh"), str(source), str(ROOT)]))
    if name == "pid_regulator":
        flags.append("--float-as-q=8.8")
    if target == "sv-mmio":
        flags.append("--bus=apb")
    with tempfile.TemporaryDirectory(prefix="takt735-") as work:
        work = Path(work)
        first, second = work / "first", work / "second"
        for output in [first, second]:
            run([str(TAKTC), "compile", str(source), *flags, "-t", target, "-o", str(output)])
        names = sorted(p.name for p in first.glob("*.sv"))
        assert names == sorted(p.name for p in second.glob("*.sv")), "состав вывода"
        for filename in names:
            data = (first / filename).read_bytes()
            assert data == (second / filename).read_bytes(), f"недетерминизм: {filename}"
            committed = ROOT / "examples/generated" / target / filename
            if update:
                committed.write_bytes(data)
            else:
                assert data == committed.read_bytes(), f"устаревший пример: {committed}"
        module = name + ("_apb" if target == "sv-mmio" else "")
        files = [str(first / filename) for filename in names]
        run(["verilator", "--lint-only", "-Wall", "--top-module", module, *files])
        run(["yosys", "-q", "-p", f"read_verilog -sv {' '.join(files)}; synth -top {module}"])
        tb_name = module + "_tb.sv"
        tb = ROOT / "examples/generated" / target / "tb" / tb_name
        obj = work / "obj"
        run(["verilator", "--binary", "-j", "2", "--timing", "--trace", "-Wno-fatal",
             "--top-module", "tb", "-Mdir", str(obj), "-o", "simtb", str(tb), *files])
        trace = run([str(obj / "simtb")], cwd=work)
        assert "OK" in trace, f"тестбенч без подтверждения: {tb}\n{trace}"
    print(f"PASS {target}/{name}: generate x2, committed, Verilator, Yosys, tb", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--update", action="store_true", help="обновить порождённые SV-файлы")
    args = parser.parse_args()
    for example in ["stacker", "elevator_mini", "regulator", "pid_regulator", "batch_cycle", "port_arrows"]:
        check("sv", example, args.update)
    for example in ["stacker", "regulator"]:
        check("sv-mmio", example, args.update)
