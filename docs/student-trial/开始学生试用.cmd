@echo off
powershell.exe -ExecutionPolicy RemoteSigned -File "%~dp0..\..\scripts\start-student-trial.ps1" %*
if errorlevel 1 pause
