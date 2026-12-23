
!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  ${if} ${Silent}
  ${andIf} ${isUpdated}
    StrCpy $R1 0
    waitForExit:
    !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0
    ${if} $R0 == 0
      IntOp $R1 $R1 + 1
      ${if} $R1 > 10
        Quit
      ${endIf}
      Sleep 1000
      Goto waitForExit
    ${endIf}
  ${else}
    checkOpen:
    !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0
    ${if} $R0 == 0
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${PRODUCT_NAME} is open. Save your work and close it, then choose Retry." /SD IDCANCEL IDRETRY checkOpen
      Quit
    ${endIf}
  ${endIf}
!macroend

!macro eachFileType ACTION
  !insertmacro ${ACTION} figcraft Document
  !insertmacro ${ACTION} fig Document
  !insertmacro ${ACTION} svg Image
  !insertmacro ${ACTION} png Image
  !insertmacro ${ACTION} jpg Image
  !insertmacro ${ACTION} jpeg Image
  !insertmacro ${ACTION} webp Image
  !insertmacro ${ACTION} gif Image
!macroend

!macro offerOpenWith EXT KIND
  WriteRegStr SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "BlackholeDesign.${KIND}" ""
!macroend

!macro withdrawOpenWith EXT KIND
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "BlackholeDesign.${KIND}"
!macroend

!macro addKind KIND NAME
  WriteRegStr SHELL_CONTEXT "Software\Classes\BlackholeDesign.${KIND}" "" "${NAME}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\BlackholeDesign.${KIND}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\BlackholeDesign.${KIND}\shell\open" "FriendlyAppName" "${PRODUCT_NAME}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\BlackholeDesign.${KIND}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend

!macro refreshFileTypes
  System::Call "shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)"
!macroend

!macro customInstall
  !insertmacro addKind Document "Blackhole Design document"
  !insertmacro addKind Image "Image"
  !insertmacro eachFileType offerOpenWith
  ReadRegStr $R0 SHELL_CONTEXT "Software\Classes\.figcraft" ""
  ${if} $R0 == ""
    WriteRegStr SHELL_CONTEXT "Software\Classes\.figcraft" "" "BlackholeDesign.Document"
  ${endIf}
  !insertmacro refreshFileTypes
!macroend

!macro customUnInstall
  !insertmacro eachFileType withdrawOpenWith
  ReadRegStr $R0 SHELL_CONTEXT "Software\Classes\.figcraft" ""
  ${if} $R0 == "BlackholeDesign.Document"
    DeleteRegValue SHELL_CONTEXT "Software\Classes\.figcraft" ""
  ${endIf}
  DeleteRegKey SHELL_CONTEXT "Software\Classes\BlackholeDesign.Document"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\BlackholeDesign.Image"
  !insertmacro refreshFileTypes
!macroend
