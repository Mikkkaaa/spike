"""Build the public Spike Mini App from an explicit file list."""

from pathlib import Path
from shutil import copyfile, rmtree
from tempfile import TemporaryDirectory
import os
import re

PRODUCT = Path(__file__).resolve().parent
BRAND = PRODUCT.parent / "shared" / "brand"
OUTPUT = PRODUCT / "dist"

APP_FILES = (
    "index.html",
    "src/app.mjs",
    "src/archive.mjs",
    "src/campaign-agent.mjs",
    "src/creative.mjs",
    "src/demo-report.mjs",
    "src/search.mjs",
    "src/placements.mjs",
    "src/placement-import.mjs",
    "src/open-placements.mjs",
    "src/campaigns.mjs",
    "src/campaign-data.mjs",
    "src/analysis.mjs",
    "src/measured.mjs",
    "src/csv.mjs",
    "src/history.mjs",
    "src/wordstat-config.mjs",
    "src/styles.css",
    "examples/public.csv",
    "examples/public.json",
    "examples/news.json",
    "examples/campaign-archive.json",
    "examples/wordstat-three.json",
    "examples/admonitor-open-cards.csv",
    "examples/README.md",
)

BRAND_FILES = (
    "tokens.css",
    "logo/spike-icon.svg",
    "logo/spike-mark-dark-bg.svg",
    "fonts/Inter-Regular.ttf",
    "fonts/Inter-SemiBold.ttf",
    "fonts/Inter-Bold.ttf",
    "fonts/Inter-LICENSE.txt",
    "fonts/JetBrainsMono-Medium.ttf",
    "fonts/JetBrainsMono-OFL.txt",
)


def build():
    endpoint = os.environ.get("WORDSTAT_ENDPOINT", "")
    if endpoint and not re.fullmatch(r"https://functions\.yandexcloud\.net/[a-z0-9]{20}", endpoint):
        raise SystemExit("WORDSTAT_ENDPOINT must be one exact HTTPS Yandex Cloud Functions endpoint.")
    if OUTPUT.is_symlink() or (OUTPUT.exists() and not (OUTPUT / ".nojekyll").is_file()):
        raise SystemExit(f"Move the existing directory before building: {OUTPUT}")

    with TemporaryDirectory(dir=PRODUCT, prefix=".build-") as folder:
        stage = Path(folder) / "site"
        for name in APP_FILES:
            source = PRODUCT / name
            target = stage / name
            target.parent.mkdir(parents=True, exist_ok=True)
            if name in {"index.html", "src/styles.css"}:
                shared_path = "../shared/brand/" if name == "index.html" else "../../shared/brand/"
                built_path = "./brand/" if name == "index.html" else "../brand/"
                content = source.read_text(encoding="utf-8")
                target.write_text(content.replace(shared_path, built_path), encoding="utf-8")
            elif name == "src/wordstat-config.mjs":
                target.write_text(f'export const WORDSTAT_ENDPOINT = {endpoint!r};\n', encoding="utf-8")
            else:
                copyfile(source, target)

        for name in BRAND_FILES:
            target = stage / "brand" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            copyfile(BRAND / name, target)

        (stage / ".nojekyll").touch()
        if OUTPUT.exists():
            rmtree(OUTPUT)
        stage.rename(OUTPUT)

    print(f"Built {OUTPUT}")


if __name__ == "__main__":
    build()
