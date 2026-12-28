use framework "Foundation"
use scripting additions

on run argv
  set {theId, theInput} to argv
  tell application "Shortcuts Events"
    if not (exists shortcut id theId) then error "There is no shortcut with the id " & quote & theId & quote & ". list_shortcuts gives each one's id." number 1000
    set theName to name of shortcut id theId
    with timeout of 3600 seconds
      if theInput is "" then
        set theResult to run shortcut id theId
      else
        set theResult to run shortcut id theId with input theInput
      end if
    end timeout
  end tell
  set theAnswer to current application's NSMutableDictionary's new()
  theAnswer's setObject:theName forKey:"ran"
  set theRows to current application's NSMutableArray's new()
  if theResult is not missing value then
    if class of theResult is not list then set theResult to {theResult}
    repeat with theItem in theResult
      theRows's addObject:(my valueOf(contents of theItem))
    end repeat
  end if
  theAnswer's setObject:theRows forKey:"output"
  return my printed(theAnswer)
end run

on valueOf(theItem)
  if class of theItem is date then return my isoOf(theItem)
  if class of theItem is in {alias, «class furl»} then
    set theName to (current application's NSString's stringWithString:(POSIX path of theItem))'s lastPathComponent() as text
    return "(a file, " & theName & ", which stays with Shortcuts: only a shortcut that saves it to a folder gives it to you)"
  end if
  try
    set theRow to current application's NSArray's arrayWithObject:theItem
    if (current application's NSJSONSerialization's isValidJSONObject:theRow) as boolean then return theItem
  end try
  try
    return theItem as text
  on error
    return "(" & (class of theItem as text) & ", which can't be shown as text)"
  end try
end valueOf

on isoOf(theDate)
  set theFormatter to current application's NSISO8601DateFormatter's new()
  theFormatter's setTimeZone:(current application's NSTimeZone's localTimeZone())
  return (theFormatter's stringFromDate:theDate) as text
end isoOf

on printed(theAnswer)
  set theData to current application's NSJSONSerialization's dataWithJSONObject:theAnswer options:0 |error|:(missing value)
  return (current application's NSString's alloc()'s initWithData:theData encoding:4) as text
end printed
