"""Record the selected precheck commands for the integrated TAKT-750 branch."""
import json
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[3]
evidence = Path(__file__).resolve().parent
checks = [
    ['cargo', 'build', '-j', '2', '-p', 'takt-lang', '--features', 'lsp', '--bin', 'taktc', '--bin', 'takt-lsp', '-p', 'takt-sim', '--bin', 'takt-sim', '--offline'],
    ['cargo', 'fmt', '--all', '--check'],
    ['cargo', 'test', '-j', '2', '-p', 'takt-lang', '--features', 'lsp', '--lib', 'version::', '--offline'],
    ['cargo', 'test', '-j', '2', '-p', 'takt-lang', '--features', 'lsp', '--test', 'targets', 'cli_version_tests', '--offline'],
    ['cargo', 'clippy', '-j', '2', '-p', 'takt-lang', '--features', 'lsp', '--bin', 'taktc', '--bin', 'takt-lsp', '-p', 'takt-sim', '--bin', 'takt-sim', '--offline', '--', '-D', 'warnings'],
    ['python3', 'docs/measurements/takt-750-evidence/cli-smoke.py'],
    ['python3', 'scripts/check-links.py', '--self-test'],
    ['python3', 'scripts/check-links.py'],
    ['sh', 'scripts/test-check-comments.sh'],
    ['python3', 'scripts/check-comments.py'],
    ['sh', 'scripts/test-check-messages.sh'],
    ['python3', 'scripts/check-messages.py'],
    ['sh', 'scripts/test-check-message-literals.sh'],
    ['python3', 'scripts/check-message-literals.py'],
    ['sh', 'scripts/test-book-flags.sh'],
    ['python3', 'scripts/check-book-flags.py'],
    ['sh', 'scripts/check-language-version.sh'],
    ['sh', 'scripts/test-check-docs-style.sh'],
    ['python3', 'scripts/check-docs-style.py'],
    ['sh', 'scripts/test-check-plugin-webview.sh'],
    ['python3', 'scripts/check-plugin-webview.py'],
    ['git', 'diff', '--check'],
]
results = []
for index, command in enumerate(checks):
    log = evidence / f'check-{index:02}.log'
    with log.open('w') as output:
        result = subprocess.run(command, cwd=root, stdout=output, stderr=subprocess.STDOUT)
    content = '\n'.join(line.rstrip() for line in log.read_text().splitlines()).rstrip('\n')
    log.write_text(content + '\n' if content else '')
    results.append({'command': command, 'exit': result.returncode, 'log': log.name})
    (evidence / 'checks.json').write_text(json.dumps(results, ensure_ascii=False, indent=2) + '\n')
    print(index, result.returncode, ' '.join(command), flush=True)
