const form = document.getElementById("rsvp");
const thanks = document.getElementById("thanks");

function readForm() {
  return {
    diet: document.getElementById("diet").value.trim(),
    guests: Number(document.getElementById("guests").value),
    name: document.getElementById("name").value.trim(),
  };
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const rsvp = readForm();
  localStorage.setItem("rsvp", JSON.stringify(rsvp));
  form.hidden = true;
  thanks.hidden = false;
});
