# Gives each project a tab group of its own, showing its folder, named for
# its work and under the project in the sidebar: bash group.sh "<project>" "<group name>" ["<project>" "<group name>"]...
# Prints each group's address, for the reply to link.

while [ $# -ge 2 ]; do
  project="$1"
  name="$2"
  shift 2
  folder=$(instrument projects list --json | jq -r --arg p "$project" '.[] | select(.name == $p) | .folder')
  if [ -z "$folder" ]; then
    echo "$project: no project by that name; instrument projects list names them."
    continue
  fi
  tab=$(instrument window show "$folder/" --behind --new | rg -o 'tab_[0-9A-Z]+' | head -1)
  if [ -z "$tab" ]; then
    echo "$project: its folder did not open in a tab."
    continue
  fi
  group=$(instrument window group "$tab" | rg -o 'group:[0-9a-f-]+' | head -1)
  if [ -z "$group" ]; then
    echo "$project: no tab group was made."
    continue
  fi
  instrument window name "$group" "$name" >/dev/null
  instrument window project "$project" "$group" >/dev/null
  echo "$project: [$project](instrument://group/$group)"
done
