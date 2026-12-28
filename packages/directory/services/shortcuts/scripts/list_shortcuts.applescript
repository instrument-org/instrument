use framework "Foundation"
use scripting additions

on run argv
  set theQuery to item 1 of argv
  set theFolder to item 2 of argv
  set theLimit to 100
  if item 3 of argv is not "" then set theLimit to item 3 of argv as integer
  tell application "Shortcuts Events"
    set theNames to name of every shortcut
    set theIds to id of every shortcut
    set theFolders to folder of every shortcut
    set theInputs to accepts input of every shortcut
    set theCounts to action count of every shortcut
  end tell
  set theRows to current application's NSMutableArray's new()
  set theTotal to 0
  repeat with n from 1 to count of theNames
    set theName to item n of theNames
    set theFolderName to my folderNameOf(item n of theFolders)
    if (theQuery is "" or theName contains theQuery) and (theFolder is "" or theFolderName is theFolder) then
      set theTotal to theTotal + 1
      if theTotal ≤ theLimit then
        set theRow to current application's NSMutableDictionary's new()
        theRow's setObject:(item n of theIds) forKey:"id"
        theRow's setObject:theName forKey:"name"
        if theFolderName is not "" then theRow's setObject:theFolderName forKey:"folder"
        theRow's setObject:(current application's NSNumber's numberWithBool:(item n of theInputs)) forKey:"takesInput"
        theRow's setObject:(item n of theCounts) forKey:"actions"
        theRows's addObject:theRow
      end if
    end if
  end repeat
  set theAnswer to current application's NSMutableDictionary's new()
  theAnswer's setObject:theRows forKey:"shortcuts"
  theAnswer's setObject:theTotal forKey:"total"
  return my printed(theAnswer)
end run

on folderNameOf(theFolder)
  if theFolder is missing value then return ""
  tell application "Shortcuts Events" to return name of theFolder
end folderNameOf

on printed(theAnswer)
  set theData to current application's NSJSONSerialization's dataWithJSONObject:theAnswer options:0 |error|:(missing value)
  return (current application's NSString's alloc()'s initWithData:theData encoding:4) as text
end printed
