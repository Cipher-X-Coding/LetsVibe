"""Packs plugin/ravand into the zip the dashboard offers for download."""
import pathlib
import zipfile

root = pathlib.Path(__file__).resolve().parent.parent
target = root / 'apps/web/public/ravand-plugin.zip'
target.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
    for path in sorted(p for p in (root / 'plugin/ravand').rglob('*') if p.suffix in ('.php', '.js', '.css', '.woff2', '.txt')):
        archive.write(path, path.relative_to(root / 'plugin'))
print(f'wrote {target.relative_to(root)}')
