/** The house rules every agent works by. They live in Meko's collective memory, and each correction quotes the one it applied. */
export const RULES = [
  'Rule: A conclusion counts as changed when removing the withdrawn paper flips the direction of the effect, or moves it across the line between a clear effect and no clear effect.',
  'Rule: A conclusion still holds after a withdrawal when the direction and the clarity of the effect stay the same. The new numbers replace the old ones anyway.',
  'Rule: When no trials are left after a withdrawal, say that there is no evidence, not that there is no effect.',
  'Rule: Never delete a withdrawn finding. Keep it with its notice, so anyone can see what an earlier answer was built on.',
  'Rule: An answer relied on a paper only when the answer says so and the call log shows the lookup. If the two disagree, warn a person.',
]
