; Open HWP Windows NSIS Hooks — Register .hwp and .hwpx document icons & ProgIDs
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Classes\.hwp" "" "OpenHWP.HwpDocument"
  WriteRegStr HKCU "Software\Classes\OpenHWP.HwpDocument" "" "Hancom HWP Document"
  WriteRegStr HKCU "Software\Classes\OpenHWP.HwpDocument\DefaultIcon" "" "$INSTDIR\resources\icons\doc-hwp.ico,0"
  WriteRegStr HKCU "Software\Classes\OpenHWP.HwpDocument\shell\open\command" "" '"$INSTDIR\Open HWP.exe" "%1"'

  WriteRegStr HKCU "Software\Classes\.hwpx" "" "OpenHWP.HwpxDocument"
  WriteRegStr HKCU "Software\Classes\OpenHWP.HwpxDocument" "" "Hancom HWPX Document"
  WriteRegStr HKCU "Software\Classes\OpenHWP.HwpxDocument\DefaultIcon" "" "$INSTDIR\resources\icons\doc-hwpx.ico,0"
  WriteRegStr HKCU "Software\Classes\OpenHWP.HwpxDocument\shell\open\command" "" '"$INSTDIR\Open HWP.exe" "%1"'

  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\OpenHWP.HwpDocument"
  DeleteRegKey HKCU "Software\Classes\OpenHWP.HwpxDocument"
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, p 0, p 0)'
!macroend
