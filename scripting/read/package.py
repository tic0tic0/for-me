#!/usr/bin/env python3
"""把 index.tsx / script.json / README.md 打包成 Scripting 可导入的 .scripting 文件。

仓库里的 README.md 是短版（简介 + 当前版本说明），历版更新日志单独放在
CHANGELOG.md，免得 GitHub 文件夹页把两千多行日志全展开。打包时把两者
拼回一份完整 README 放进安装包，Scripting App 里看到的说明不受影响。

用法：python3 package.py
输出：read-<script.json 里的 version>.scripting（与本文件同目录）
"""
import json
import pathlib
import zipfile

HERE = pathlib.Path(__file__).resolve().parent


def full_readme() -> str:
    readme = (HERE / "README.md").read_text(encoding="utf-8").rstrip()
    changelog_path = HERE / "CHANGELOG.md"
    if not changelog_path.exists():
        return readme + "\n"
    changelog = changelog_path.read_text(encoding="utf-8")
    # 去掉 CHANGELOG 自己的标题，拼回短版 README 后面
    body = changelog.removeprefix("# 更新日志\n\n")
    return readme + "\n\n---\n\n" + body


def main() -> None:
    version = json.loads((HERE / "script.json").read_text(encoding="utf-8"))["version"]
    out = HERE / f"read-{version}.scripting"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.write(HERE / "index.tsx", arcname="index.tsx")
        z.write(HERE / "script.json", arcname="script.json")
        z.writestr("README.md", full_readme())
    with zipfile.ZipFile(out) as z:
        bad = z.testzip()
        if bad is not None:
            raise SystemExit(f"打包校验失败：{bad}")
        names = z.namelist()
        readme_lines = z.read("README.md").decode("utf-8").count("\n")
    print(f"已生成 {out.name}（{out.stat().st_size} 字节），包内文件：{names}，README {readme_lines} 行")


if __name__ == "__main__":
    main()
