'use strict';
// One extension host per window. Use the VS Code UI language, not the OS locale.
let chinese = false;
function setLanguage(language) {
  chinese = /^zh(?:-|$)/i.test(language || '');
}
function t(english, zh) {
  return chinese ? zh : english;
}
module.exports = {setLanguage, t};
