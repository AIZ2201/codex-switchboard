from zipfile import ZipFile,ZIP_DEFLATED
import json
from pathlib import Path
base = Path(__file__).resolve().parent
p=json.loads((base / "package.json").read_text(encoding="utf-8"))
manifest=f"""<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata>
<Identity Language="en-US" Id="{p['name']}" Version="{p['version']}" Publisher="{p['publisher']}"/>
<DisplayName>{p['displayName']}</DisplayName><Description xml:space="preserve">{p['description']}</Description>
<Categories>Other</Categories><Properties>
<Property Id="Microsoft.VisualStudio.Code.Engine" Value="{p['engines']['vscode']}"/>
<Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui"/>
<Property Id="Microsoft.VisualStudio.Code.ExecutesCode" Value="true"/>
</Properties></Metadata><Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
<Dependencies/><Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets></PackageManifest>"""
types="""<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="json" ContentType="application/json"/><Default Extension="js" ContentType="application/javascript"/><Default Extension="ps1" ContentType="text/plain"/><Default Extension="vsixmanifest" ContentType="text/xml"/></Types>"""
with ZipFile(base / 'codex-switchboard.vsix','w',ZIP_DEFLATED) as z:
 z.writestr('[Content_Types].xml',types)
 z.writestr('extension.vsixmanifest',manifest)
 for f in ['package.json','extension.js','store.ps1','quota.js','pinned.js','inline.js','dashboard.js','sandbox.js']: z.write(base / f,'extension/'+f)
