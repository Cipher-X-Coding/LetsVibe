"""Packs plugin/ravand into the zip the dashboard offers for download."""
import pathlib
import zipfile

root = pathlib.Path(__file__).resolve().parent.parent
target = root / 'apps/web/public/ravand-plugin.zip'
target.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
    for path in sorted((root / 'plugin/ravand').rglob('*.php')):
        archive.write(path, path.relative_to(root / 'plugin'))
print(f'wrote {target.relative_to(root)}')
