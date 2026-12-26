#!/usr/bin/env python3
"""把 index.tsx / script.json / README.md 打包成 Scripting 可导入的 .scripting 文件。

用法：python3 package.py
输出：floating-clock-<script.json 里的 version>.scripting（与本文件同目录）
"""
import json
import pathlib
import zipfile

HERE = pathlib.Path(__file__).resolve().parent


def main() -> None:
    version = json.loads((HERE / "script.json").read_text(encoding="utf-8"))["version"]
    out = HERE / f"floating-clock-{version}.scripting"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.write(HERE / "index.tsx", arcname="index.tsx")
        z.write(HERE / "script.json", arcname="script.json")
        z.write(HERE / "README.md", arcname="README.md")
    with zipfile.ZipFile(out) as z:
        bad = z.testzip()
        if bad is not None:
            raise SystemExit(f"打包校验失败：{bad}")
        names = z.namelist()
    print(f"已生成 {out.name}（{out.stat().st_size} 字节），包内文件：{names}")


if __name__ == "__main__":
    main()
