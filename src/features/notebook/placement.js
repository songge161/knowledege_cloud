export function linkedNoteId(card, answerNotes = {}) {
  if (card.sourceNoteId) return card.sourceNoteId;
  if (card.sourceTurn && answerNotes[card.sourceTurn])
    return answerNotes[card.sourceTurn];
  const [reference] = card.references || [];
  // Older note-to-card actions stored only the document ID and title.
  if (
    card.references?.length === 1 &&
    reference?.id?.startsWith("note:") &&
    Object.keys(reference).every((key) => key === "id" || key === "title")
  )
    return reference.id;
}

export function noteLocationsFollowingCards(notes, cards, moves, answerNotes) {
  const movesByCard = new Map(moves.map((move) => [move.id, move]));
  const locations = {};
  for (const note of notes) {
    const cardsHere = cards.filter(
      (card) =>
        card.subjects.includes(note.scope) &&
        linkedNoteId(card, answerNotes) === note.id,
    );
    if (!cardsHere.length) continue;
    const [first] = cardsHere;
    const target = movesByCard.get(first.id)?.to;
    if (!target || target === note.scope) continue;
    if (
      cardsHere.every(({ id }) => {
        const move = movesByCard.get(id);
        return move?.to === target && move.from.includes(note.scope);
      })
    ) {
      locations[note.id] = { scope: target, book: note.book };
    }
  }
  return locations;
}
