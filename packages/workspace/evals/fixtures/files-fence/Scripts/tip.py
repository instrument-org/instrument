"""Split a restaurant bill with a 15% tip."""
import sys

bill = float(sys.argv[1])
people = int(sys.argv[2]) if len(sys.argv) > 2 else 1

tip = bill * 0.15
total = bill + tip
print(f"Tip: ${tip:.2f}")
print(f"Total: ${total:.2f}")
print(f"Each of {people}: ${total / people:.2f}")
