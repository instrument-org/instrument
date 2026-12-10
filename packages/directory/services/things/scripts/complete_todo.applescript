use framework "Foundation"
use scripting additions

on run argv
  set theToDo to my oneOpen(item 1 of argv)
  tell application "Things3"
    set theName to name of theToDo
    set status of theToDo to completed
  end tell
  set theAnswer to current application's NSMutableDictionary's new()
  theAnswer's setObject:theName forKey:"completed"
  return my printed(theAnswer)
end run

on oneOpen(theId)
  tell application "Things3"
    if not (exists to do id theId) then error "No to-do has the id " & quote & theId & quote & ". today, inbox, search and projects give each to-do's id." number 1000
    set theToDo to to do id theId
    if status of theToDo is not open then error "That to-do is already completed or canceled." number 1000
    return theToDo
  end tell
end oneOpen

on printed(theAnswer)
  set theData to current application's NSJSONSerialization's dataWithJSONObject:theAnswer options:0 |error|:(missing value)
  return (current application's NSString's alloc()'s initWithData:theData encoding:4) as text
end printed
