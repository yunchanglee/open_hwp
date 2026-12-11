; Open HWP Windows NSIS Hooks — Register .hwp and .hwpx document icons & ProgIDs
!include "LogicLib.nsh"

!macro NSIS_HOOK_POSTINSTALL
  ; Backup existing .hwp association if not already OpenHWP
  ReadRegStr $0 HKCU "Software\Classes\.hwp" ""
  ${If} $0 != ""
  ${AndIf} $0 != "OpenHWP.HwpDocument"
    WriteRegStr HKCU "Software\Classes\.hwp" "OpenHWP.Backup" "$0"
  ${EndIf}
  WriteRegStr HKCU "Software\Classes\.hwp" "" "OpenHWP.HwpDocument"
  WriteRegStr HKCU "Software\Classes\OpenHWP.HwpDocument" "" "Hancom HWP Document"
  WriteRegStr HKCU "Software\Classes\OpenHWP.HwpDocument\DefaultIcon" "" "$INSTDIR\resources\icons\doc-hwp.ico,0"
  WriteRegStr HKCU "Software\Classes\OpenHWP.HwpDocument\shell\open\command" "" '"$INSTDIR\open-hwp.exe" "%1"'

  ; Backup existing .hwpx association if not already OpenHWP
  ReadRegStr $1 HKCU "Software\Classes\.hwpx" ""
  ${If} $1 != ""
  ${AndIf} $1 != "OpenHWP.HwpxDocument"
    WriteRegStr HKCU "Software\Classes\.hwpx" "OpenHWP.Backup" "$1"
  ${EndIf}
  WriteRegStr HKCU "Software\Classes\.hwpx" "" "OpenHWP.HwpxDocument"
  WriteRegStr HKCU "Software\Classes\OpenHWP.HwpxDocument" "" "Hancom HWPX Document"
  WriteRegStr HKCU "Software\Classes\OpenHWP.HwpxDocument\DefaultIcon" "" "$INSTDIR\resources\icons\doc-hwpx.ico,0"
  WriteRegStr HKCU "Software\Classes\OpenHWP.HwpxDocument\shell\open\command" "" '"$INSTDIR\open-hwp.exe" "%1"'

  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Restore or clean .hwp association
  ReadRegStr $0 HKCU "Software\Classes\.hwp" ""
  ${If} $0 == "OpenHWP.HwpDocument"
    ReadRegStr $1 HKCU "Software\Classes\.hwp" "OpenHWP.Backup"
    ${If} $1 != ""
      WriteRegStr HKCU "Software\Classes\.hwp" "" "$1"
      DeleteRegValue HKCU "Software\Classes\.hwp" "OpenHWP.Backup"
    ${Else}
      DeleteRegValue HKCU "Software\Classes\.hwp" ""
      DeleteRegKey /ifempty HKCU "Software\Classes\.hwp"
    ${EndIf}
  ${EndIf}

  ; Restore or clean .hwpx association
  ReadRegStr $0 HKCU "Software\Classes\.hwpx" ""
  ${If} $0 == "OpenHWP.HwpxDocument"
    ReadRegStr $1 HKCU "Software\Classes\.hwpx" "OpenHWP.Backup"
    ${If} $1 != ""
      WriteRegStr HKCU "Software\Classes\.hwpx" "" "$1"
      DeleteRegValue HKCU "Software\Classes\.hwpx" "OpenHWP.Backup"
    ${Else}
      DeleteRegValue HKCU "Software\Classes\.hwpx" ""
      DeleteRegKey /ifempty HKCU "Software\Classes\.hwpx"
    ${EndIf}
  ${EndIf}

  DeleteRegKey HKCU "Software\Classes\OpenHWP.HwpDocument"
  DeleteRegKey HKCU "Software\Classes\OpenHWP.HwpxDocument"
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, p 0, p 0)'
!macroend
