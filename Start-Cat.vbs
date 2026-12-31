Set WshShell = CreateObject("WScript.Shell")
Set FSO = CreateObject("Scripting.FileSystemObject")
strPath = FSO.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = strPath
tauriDist = strPath & "\dist\British-Shorthair-Cat-Tauri.exe"
tauriTarget = strPath & "\src-tauri\target\release\british-shorthair-cat.exe"
If FSO.FileExists(tauriDist) Then
  WshShell.Run """" & tauriDist & """", 0, False
ElseIf FSO.FileExists(tauriTarget) Then
  WshShell.Run """" & tauriTarget & """", 0, False
Else
  WshShell.Run """" & strPath & "\node_modules\electron\dist\electron.exe"" """ & strPath & """", 0, False
End If
