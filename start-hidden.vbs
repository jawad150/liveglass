' LiveGlass - Instagram Live Studio
' Starts the dashboard in the background with no window (used by the Windows Startup shortcut).
' Desktop notifications keep working while it runs. Output goes to data\server.log.
' To stop it: stop.bat. To stop auto-start: autostart-off.bat.

Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
q = Chr(34)

dir = fso.GetParentFolderName(WScript.ScriptFullName)
If Not fso.FolderExists(dir & "\data") Then fso.CreateFolder(dir & "\data")

' keep the log small
logFile = dir & "\data\server.log"
If fso.FileExists(logFile) Then
  If fso.GetFile(logFile).Size > 5242880 Then fso.DeleteFile logFile
End If

nodeExe = "node"
If fso.FileExists("C:\Program Files\nodejs\node.exe") Then nodeExe = "C:\Program Files\nodejs\node.exe"

sh.CurrentDirectory = dir
' cmd /s /c ""node.exe" server.js >> "data\server.log" 2>&1"
cmdLine = "cmd /s /c " & q & q & nodeExe & q & " server.js >> " & q & "data\server.log" & q & " 2>&1" & q
sh.Run cmdLine, 0, False
