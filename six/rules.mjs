export const CHALLENGES = {
  first: {
    image: '../images/pantbleu.png',
    label: 'Trousers card',
    message: 'Tell the table one thing that made you smile today.'
  },
  second: {
    image: '../images/tshirtbleu.png',
    label: 'T-shirt card',
    message: 'Name a song you would put on the table’s playlist.'
  },
  third: {
    image: '../images/basbleu.png',
    label: 'Underwear card',
    message: 'Give an imaginary award to someone at the table.'
  },
  later: {
    message: '{player} chooses your next challenge!'
  }
};

export const MAX_PLAYERS = 6;
export const MAX_DEFEATS = 6;
const CARD_PATHS = {
  A: ['second', 'first', 'third'],
  B: ['first', 'second', 'third'],
  C: ['first', 'third', 'second']
};

export function drawCardPath(pick) {
  return ['A', 'A', 'B', 'C'][pick(4)];
}

export function challengeFor(player) {
  const path = CARD_PATHS[player.cardPath] || CARD_PATHS.B;
  return CHALLENGES[path[player.defeats - 1]] || CHALLENGES.later;
}

export const DICE_PER_CYCLE = 6;
export const ROLL_MS = 1950;
export const READ_MS = 750;
export const SELECTION_MS = 840;
export const FACE_POSITIONS = [
  [], [5], [1, 9], [1, 5, 9], [1, 3, 7, 9], [1, 3, 5, 7, 9], [1, 3, 4, 6, 7, 9]
];

export function randomBelow(limit) {
  // Reject the incomplete range so every remainder has the same number of inputs.
  const range = 2 ** 32;
  const ceiling = range - (range % limit);
  const word = new Uint32Array(1);
  do {
    crypto.getRandomValues(word);
  } while (word[0] >= ceiling);
  return word[0] % limit;
}

