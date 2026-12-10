// live "used/max" counter for inputs with data-count
for (const input of document.querySelectorAll("input[data-count]")) {
  const out = document.createElement("span");
  out.className = "count";
  input.insertAdjacentElement("afterend", out);
  const update = () => { out.textContent = input.value.length + "/" + input.maxLength; };
  input.addEventListener("input", update);
  update();
}
