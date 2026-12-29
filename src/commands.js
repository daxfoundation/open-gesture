// The commands a gesture can be bound to. A pack picks from these; it can't invent one.
export const CMD_ENUM = new Set([
  'grab', 'drop', 'left', 'right', 'up', 'down', 'home', 'deeper', 'back',
  'pin', 'focus', 'claim', 'release', 'carry',
]);
