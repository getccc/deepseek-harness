"""One cloud document task, reading only its explicitly supplied files and returning a bounded result."""
import base64
import csv
import io
import json
import os
from pathlib import Path
import resource
import stat
import subprocess
import sys
import tempfile


def leaf(value):
    if not isinstance(value, str) or not value or len(value.encode()) > 200 or value in (".", ".."):
        raise ValueError("invalid-name")
    if "/" in value or "\\" in value or any(ord(c) < 32 for c in value):
        raise ValueError("invalid-name")
    return value


def read_output(directory, name, limit):
    descriptor = os.open(directory / leaf(name), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(descriptor, "rb") as handle:
        info = os.fstat(handle.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
            raise ValueError("output-limit")
        data = handle.read(limit + 1)
        if len(data) > limit:
            raise ValueError("output-limit")
        return data


def office(path, title, content):
    extension = path.suffix.lower()
    if extension == ".docx":
        from docx import Document
        document = Document()
        document.add_heading(title, 0)
        for para in content.splitlines():
            if para.startswith("# "):
                document.add_heading(para[2:], 1)
            else:
                document.add_paragraph(para)
        document.save(path)
    elif extension == ".xlsx":
        from openpyxl import Workbook
        book = Workbook(write_only=True)
        sheet = book.create_sheet("Data")
        from openpyxl.cell import WriteOnlyCell
        for row in csv.reader(io.StringIO(content)):
            cells = []
            for value in row:
                cell = WriteOnlyCell(sheet, value=value)
                cell.data_type = "s"
                cells.append(cell)
            sheet.append(cells)
        book.save(path)
    elif extension == ".pptx":
        from pptx import Presentation
        slides = Presentation()
        cover = slides.slides.add_slide(slides.slide_layouts[0])
        cover.shapes.title.text = title
        for section in content.split("\n\n"):
            lines = section.strip().splitlines()
            if lines:
                slide = slides.slides.add_slide(slides.slide_layouts[1])
                slide.shapes.title.text = lines[0].removeprefix("# ")
                slide.placeholders[1].text = "\n".join(lines[1:])
        slides.save(path)
    else:
        raise ValueError("unsupported-format")


def text_parts(source, root):
    ext = source.suffix.lower()
    if ext == ".docx":
        from docx import Document
        doc = Document(source)
        yield from (p.text + "\n" for p in doc.paragraphs)
        for table in doc.tables:
            yield from ("\t".join(c.text for c in row.cells) + "\n" for row in table.rows)
    elif ext == ".pptx":
        from pptx import Presentation
        for slide in Presentation(source).slides:
            for shape in slide.shapes:
                if shape.has_text_frame:
                    yield shape.text + "\n"
    elif ext == ".xlsx":
        from openpyxl import load_workbook
        book = load_workbook(source, read_only=True, data_only=True)
        try:
            for sheet in book:
                yield "[" + sheet.title + "]\n"
                for row in sheet.values:
                    yield "\t".join("" if v is None else str(v) for v in row) + "\n"
        finally:
            book.close()
    else:
        if ext == ".pdf":
            converted = root / ".extracted.txt"
            subprocess.run(["/usr/bin/pdftotext", "-enc", "UTF-8", str(source), str(converted)],
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
            source = converted
        elif ext not in (".txt", ".md", ".json", ".csv", ".tsv", ".log"):
            raise ValueError("unsupported-format")
        with source.open(encoding="utf-8-sig", errors="replace") as stream:
            while data := stream.read(8192):
                yield data


def execute(request):
    limit = int(request["maxOutputBytes"])
    if limit < 1:
        raise ValueError("invalid-limit")
    with tempfile.TemporaryDirectory(prefix="task-", dir="/tmp") as work:
        root = Path(work)
        os.chdir(root)
        os.environ.update(HOME=work, TMPDIR=work, LANG="C.UTF-8")
        files = {}
        for entry in request["inputs"]:
            name = leaf(entry["name"])
            if name in files:
                raise ValueError("duplicate-filenames")
            files[name] = root / name
            with files[name].open("xb") as handle:
                handle.write(base64.b64decode(entry["data"], validate=True))
        resource.setrlimit(resource.RLIMIT_FSIZE, (limit, limit))
        action = request["action"]
        operation = action["operation"]
        destination = leaf(action["name"])
        if destination in files:
            raise ValueError("existing-output")
        output = root / destination
        if operation == "office":
            office(output, action["title"], action["content"])
        elif operation == "extract":
            if len(files) != 1:
                raise ValueError("invalid-extract")
            skip, remaining = action["offset"], action["limit"] + 1
            with output.open("x", encoding="utf-8") as result:
                for part in text_parts(next(iter(files.values())), root):
                    if skip >= len(part):
                        skip -= len(part)
                        continue
                    part = part[skip:skip + remaining]
                    skip = 0
                    result.write(part)
                    remaining -= len(part)
                    if remaining == 0:
                        break
        elif operation == "preview":
            if len(files) != 1 or output.suffix != ".pdf":
                raise ValueError("invalid-preview")
            source = next(iter(files.values()))
            if source.suffix.lower() not in (".docx", ".xlsx", ".pptx", ".txt", ".csv"):
                raise ValueError("unsupported-format")
            target = root / ".preview"
            target.mkdir()
            subprocess.run(["/usr/bin/soffice", "-env:UserInstallation=" + (root / ".office-profile").as_uri(),
                            "--headless", "--convert-to", "pdf", "--outdir", str(target), str(source)],
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
            (target / (source.stem + ".pdf")).rename(output)
        elif operation == "python":
            subprocess.run([sys.executable, "-I", "-B", "-c", action["content"]],
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
        elif operation == "command":
            command = action["command"]
            if command not in ("wc", "sort", "uniq", "head", "tail") or len(files) != 1:
                raise ValueError("unsupported-command")
            with next(iter(files.values())).open("rb") as source, output.open("xb") as target:
                subprocess.run(["/usr/bin/" + command], stdin=source, stdout=target, stderr=subprocess.DEVNULL, check=True)
        else:
            raise ValueError("unsupported-operation")
        data = read_output(root, destination, limit)
        return {"name": destination, "data": base64.b64encode(data).decode("ascii")}


if __name__ == "__main__":
    try:
        print(json.dumps(execute(json.load(sys.stdin)), ensure_ascii=True))
    except (KeyError, OSError, ValueError, subprocess.SubprocessError):
        print(json.dumps({"error": "document-task-failed"}))
        sys.exit(1)
