#!/usr/bin/env python3
"""Список исполняемых примеров и библиотек, достижимых из них.

Грамматику проверяет существующий parser через `taktc fmt --stdin`. Здесь
читаются только директивы разобранного исходника, без проверки грамматики.
Пути разрешаются рядом с импортёром, как в проверках без дополнительных -I.
Комментарии и строковые литералы не создают рёбер графа.
"""

import re
import subprocess
import sys
from pathlib import Path


TOKENS = re.compile(
    r'//[^\n]*|/\*.*?\*/|(?:unicode)?"(?:\\.|[^"\\])*"|(?:unicode)?\'(?:\\.|[^\'\\])*\'|\w+|[^\s]',
    re.S,
)


def declarations(text):
    """Импорты уровня модели и собственный start в разобранном файле."""
    tokens = [t for t in TOKENS.findall(text) if not t.startswith(("//", "/*"))]
    imports = []
    root = False
    scopes = []
    model = False
    i = 0
    while i < len(tokens):
        token = tokens[i]
        model_scope = all(scope == "model" for scope in scopes)
        if token == "import" and model_scope:
            end = tokens.index(";", i)
            directive = tokens[i + 1:end]
            if directive[0] == "{":
                directive = directive[directive.index("}") + 2:]
            elif directive[0] == "*":
                directive = directive[4:]
            elif "as" in directive:
                directive = directive[:directive.index("as")]
            first = directive[0]
            if first.startswith(('unicode"', "unicode'")):
                first = first[len("unicode"):]
            if first.startswith(('"', "'")):
                # Лексер Takt сохраняет содержимое пути без unescape.
                path = first[1:-1]
            else:
                path = "/".join(t for t in directive if t != ":") + ".takt"
            imports.append(path)
            i = end
        elif token == "start" and not scopes:
            root = True
        elif token == "model" and model_scope:
            model = True
        elif token == "{":
            scopes.append("model" if model else "block")
            model = False
        elif token == "}":
            scopes.pop()
        i += 1
    return root, imports


def manifest(root, compiler):
    files = sorted((root / "book/src").rglob("*.takt"))
    if not files:
        raise ValueError("не найдены примеры book/src/*.takt")
    declarations_by_file = {}
    for source in files:
        if any(c in str(source) for c in "\t\r\n"):
            raise ValueError(f"неподдерживаемый разделитель в пути {source!s}")
        text = source.read_text()
        parsed = subprocess.run(
            [compiler, "fmt", "--stdin"], input=text,
            text=True, capture_output=True, check=False,
        )
        if parsed.returncode:
            raise ValueError(f"{source}: отказ разбора\n{parsed.stderr}{parsed.stdout}")
        declarations_by_file[source.resolve()] = declarations(text)

    reachable = set()
    pending = [p for p, (runnable, _) in declarations_by_file.items() if runnable]
    while pending:
        importer = pending.pop()
        if importer in reachable:
            continue
        reachable.add(importer)
        for name in declarations_by_file[importer][1]:
            imported = (Path(str(importer.parent) + "/" + name)).resolve()
            if imported in declarations_by_file:
                pending.append(imported)

    for source in files:
        path = source.resolve()
        runnable, _ = declarations_by_file[path]
        kind = "library" if path in reachable and not runnable else "runnable"
        yield kind, source


def main():
    if len(sys.argv) != 3:
        print("Использование: book-example-files.py <корень> <taktc>", file=sys.stderr)
        return 1
    try:
        rows = list(manifest(Path(sys.argv[1]).resolve(), sys.argv[2]))
        for kind, source in rows:
            print(f"{kind}\t{source}")
    except (OSError, ValueError, IndexError) as error:
        print(f"book-example-files: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
