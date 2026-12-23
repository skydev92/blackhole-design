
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

!macro eachImageType ACTION
  !insertmacro ${ACTION} psd
  !insertmacro ${ACTION} png
  !insertmacro ${ACTION} jpg
  !insertmacro ${ACTION} jpeg
  !insertmacro ${ACTION} webp
  !insertmacro ${ACTION} tif
  !insertmacro ${ACTION} tiff
  !insertmacro ${ACTION} heic
  !insertmacro ${ACTION} gif
  !insertmacro ${ACTION} bmp
!macroend

!macro offerOpenWith EXT
  WriteRegStr SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "BlackholePhoto.Image" ""
!macroend

!macro withdrawOpenWith EXT
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "BlackholePhoto.Image"
!macroend

!macro refreshFileTypes
  System::Call "shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)"
!macroend

!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\BlackholePhoto.Image" "" "Image"
  WriteRegStr SHELL_CONTEXT "Software\Classes\BlackholePhoto.Image\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\BlackholePhoto.Image\shell\open" "FriendlyAppName" "${PRODUCT_NAME}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\BlackholePhoto.Image\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  !insertmacro eachImageType offerOpenWith
  !insertmacro refreshFileTypes
!macroend

!macro customUnInstall
  !insertmacro eachImageType withdrawOpenWith
  DeleteRegKey SHELL_CONTEXT "Software\Classes\BlackholePhoto.Image"
  !insertmacro refreshFileTypes
!macroend
