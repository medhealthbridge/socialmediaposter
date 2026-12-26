/** Fills in the contact line on the privacy and terms pages. Without one, the sentence in the page stays. */
const box = document.getElementById('contact');
try {
  const { contact } = await (await fetch('/api/contact')).json();
  if (contact) {
    const mail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact), link = /^https?:\/\/\S+$/i.test(contact);
    const it = document.createElement(mail || link ? 'a' : 'span');
    it.textContent = contact;
    if (mail) it.href = `mailto:${contact}`; else if (link) it.href = contact;
    box.replaceChildren(it);
  }
} catch { /* the sentence that's there is still true */ }
