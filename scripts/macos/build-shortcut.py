#!/usr/bin/env python3
"""Build the importable macOS shortcut without storing a server or credential in it."""
import plistlib
import subprocess
import tempfile
from pathlib import Path

workflow = {
    "WFWorkflowName": "Save to BookOrbit",
    "WFWorkflowClientVersion": "3036.0.4",
    "WFWorkflowMinimumClientVersion": 900,
    "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowIcon": {"WFWorkflowIconStartColor": 2071128575, "WFWorkflowIconGlyphNumber": 59648},
    "WFWorkflowTypes": ["ActionExtension", "QuickActions"],
    "WFWorkflowQuickActionSurfaces": ["Finder", "Services"],
    "WFWorkflowInputContentItemClasses": ["WFStringContentItem", "WFURLContentItem", "WFGenericFileContentItem", "WFSafariWebPageContentItem"],
    "WFWorkflowOutputContentItemClasses": [],
    "WFWorkflowActions": [{
        "WFWorkflowActionIdentifier": "is.workflow.actions.runshellscript",
        "WFWorkflowActionParameters": {
            "WFShell": "/bin/zsh",
            "WFInput": {"Value": {"Type": "ExtensionInput"}, "WFSerializationType": "WFTextTokenAttachment"},
            "WFScript": 'exec /usr/bin/python3 -I "$HOME/Library/Application Support/BookOrbit/share.py"',
            "WFPassInput": "stdin",
        },
    }],
}
if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "Save to BookOrbit.shortcut"
        path.write_bytes(plistlib.dumps(workflow, fmt=plistlib.FMT_BINARY))
        subprocess.run(["/usr/bin/shortcuts", "sign", "--mode", "anyone", "--input", path,
                        "--output", Path(__file__).parent / path.name], check=True)
