@echo off
rem Starts the exam app at http://localhost:8080 and opens it in the browser.
rem Keep this window open while using the app.
start "" "http://localhost:8080/"
node "%~dp0tools\serve.js" 8080
pause
