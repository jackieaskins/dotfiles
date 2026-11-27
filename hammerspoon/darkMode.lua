local M = {}

function M.handleDarkModeChange()
  local successful, isDarkMode =
    hs.osascript.javascript("Application('System Events').appearancePreferences.darkMode.get()")
  local useDarkMode = not successful or isDarkMode

  local home = os.getenv('HOME')

  local appearanceFile = io.open(home .. '/.appearance', 'w')
  if appearanceFile then
    appearanceFile:write(useDarkMode and 'dark' or 'light')
    appearanceFile:close()
  end

  hs.execute('tmux source ~/.tmux.conf', true)
end

return M
