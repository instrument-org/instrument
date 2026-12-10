use framework "Foundation"
use scripting additions

on run argv
  set theProject to item 1 of argv
  set theLimit to my limitOf(item 2 of argv, 50)
  if theProject is not "" then
    set theFound to missing value
    tell application "Things3"
      if exists project theProject then set theFound to to dos of project theProject
    end tell
    if theFound is missing value then error "There is no project named " & quote & theProject & quote & "." number 1000
    set theAnswer to my listed(theFound, theLimit)
    theAnswer's setObject:theProject forKey:"project"
    return my printed(theAnswer)
  end if
  tell application "Things3" to set theFound to projects
  set theRows to current application's NSMutableArray's new()
  repeat with n from 1 to count of theFound
    set theRow to my projectRow(item n of theFound)
    if theRow is not missing value then theRows's addObject:theRow
  end repeat
  set theAnswer to current application's NSMutableDictionary's new()
  theAnswer's setObject:theRows forKey:"projects"
  return my printed(theAnswer)
end run

on projectRow(theProject)
  tell application "Things3"
    if completion date of theProject is not missing value then return missing value
    set theName to name of theProject
    set theNotes to notes of theProject
    set theTags to tag names of theProject
    set theDue to due date of theProject
    set theArea to ""
    try
      set theArea to name of area of theProject
    end try
  end tell
  set theRow to current application's NSMutableDictionary's new()
  theRow's setObject:theName forKey:"name"
  if theNotes is not missing value and theNotes is not "" then theRow's setObject:theNotes forKey:"notes"
  if theTags is not missing value and theTags is not "" then theRow's setObject:theTags forKey:"tags"
  if theDue is not missing value then theRow's setObject:(my dayOf(theDue)) forKey:"deadline"
  if theArea is not "" then theRow's setObject:theArea forKey:"area"
  return theRow
end projectRow

on limitOf(theText, theDefault)
  if theText is "" then return theDefault
  return theText as integer
end limitOf

on listed(theFound, theLimit)
  set theRows to current application's NSMutableArray's new()
  set theTotal to count of theFound
  repeat with n from 1 to theTotal
    if n > theLimit then exit repeat
    theRows's addObject:(my todoRow(item n of theFound))
  end repeat
  set theAnswer to current application's NSMutableDictionary's new()
  theAnswer's setObject:theRows forKey:"todos"
  theAnswer's setObject:theTotal forKey:"total"
  return theAnswer
end listed

on todoRow(theToDo)
  tell application "Things3"
    set theId to id of theToDo
    set theName to name of theToDo
    set theNotes to notes of theToDo
    set theTags to tag names of theToDo
    set theDue to due date of theToDo
    set theStatus to ""
    if status of theToDo is completed then set theStatus to "completed"
    if status of theToDo is canceled then set theStatus to "canceled"
    set theProject to ""
    try
      set theProject to name of project of theToDo
    end try
    set theArea to ""
    try
      set theArea to name of area of theToDo
    end try
  end tell
  set theRow to current application's NSMutableDictionary's new()
  theRow's setObject:theId forKey:"id"
  theRow's setObject:theName forKey:"name"
  if theNotes is not missing value and theNotes is not "" then theRow's setObject:theNotes forKey:"notes"
  if theTags is not missing value and theTags is not "" then theRow's setObject:theTags forKey:"tags"
  if theDue is not missing value then theRow's setObject:(my dayOf(theDue)) forKey:"deadline"
  if theStatus is not "" then theRow's setObject:theStatus forKey:"status"
  if theProject is not "" then theRow's setObject:theProject forKey:"project"
  if theArea is not "" then theRow's setObject:theArea forKey:"area"
  return theRow
end todoRow

on dayOf(theDate)
  set theFormatter to current application's NSDateFormatter's new()
  theFormatter's setLocale:(current application's NSLocale's localeWithLocaleIdentifier:"en_US_POSIX")
  theFormatter's setDateFormat:"yyyy-MM-dd"
  return (theFormatter's stringFromDate:theDate) as text
end dayOf

on printed(theAnswer)
  set theData to current application's NSJSONSerialization's dataWithJSONObject:theAnswer options:0 |error|:(missing value)
  return (current application's NSString's alloc()'s initWithData:theData encoding:4) as text
end printed
