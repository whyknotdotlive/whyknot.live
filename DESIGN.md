# WhyKnot design: Tied

One cord runs through the whole site and does the work. It carries the menu, holds each site, sags under votes, tightens with each step, and ends the page. If the cord has no job on a screen, it is not there.

The cord is a fine weave in studio light: tight, soft, without shine. It must never look like a plastic tube. Shine, light and shadow come from a rendered picture of the weave, never from lines drawn on top.

Owners of the look: `frontend/src/styles/tokens.css` (values), `styles/components/tied.css` (shared parts), `styles/components/tied-pages.css` (single pages). The first two have the last word over every older rule.

## Fixed
- Turquoise and blue, and the gradient `--gradient-title` on the word "click". It is the same in light and dark, and only one word on a page wears it.
- Real pictures of real sites, large. No letter tiles; without a picture the site's own address stands in its place.
- Own components. No browser default controls, no glass, no outlines around cards, no empty stages.
- "Sponsored" is always written out, stands apart from every list, and changes no order.

## The cord
| It does | Where | Part |
|---|---|---|
| Carries the menu: each place is a plain word; the one you are on is underlined with a piece of the weave | every page | `Navigation`, `Dock` on phones |
| Holds sites; more votes hang lower | home, board | `HangingSite`, `lib/hang.ts` |
| Answers a vote: the site sinks a little once the server has counted it | home, board | `lib/widgets/board.ts` |
| Threads pictures together | home, library | `Cord` behind pictures |
| Shows progress: loose, looped, tied | how it works, submit, sign-in | `Cord` with the step's path |
| Hangs a paid place on its own two ties | board, home | `.long-tag` |
| Ends the page and starts the letter | footer | `Cord` |

The knot (`Knot`) is a picture of a real woven thing in two layers, so words and sheets can pass through it. It may touch the edge of a word; it never covers a word, a control or a number.

Strings are the same weave, thinner. They start at the cord and end at the edge of a card: no punched holes, no tags, no hooks. Choices (`.swing-tag`, `.chip`, `.tab`) are plain words with the same underline. `lib/widgets/cord.ts` lays the weave along each path; without it a plain, matt line stands there.

Liquid metal is the surprise. It appears only in the weekly and yearly wrap, as the knot that holds the winner's picture.

## Type
Unbounded speaks: names, headings, places, vote counts. Weight 600 to 900, tight. Onest explains: everything else, 16 px and up; 14 px only for a note. Both are free (OFL) and served from our own site.

## Shape and depth
Cards 26 px, rows 22 px, controls 14 to 16 px, Inner pages are calm: a heading of at most 52 px, numbers in the size of the text around them, and one left edge for heading, sentence, tabs and rows. Large letters and numbers belong to the home page, the first places and the wraps. Depth is one soft tinted shadow in three strengths. A card has no border. Dark is its own ground (deep sea green), not an inversion.

## Colour use
| Token | For |
|---|---|
| `--solid`, `--on-solid` | the one main action on a screen |
| `--quiet` | second actions, resting votes, grounds inside cards |
| `--cord-fill`, `--on-cord` | what is chosen or given: the current place, your vote |
| `--stage` | the light behind the top of a page |
Words on turquoise are always dark (`--on-cord`).

## Motion
Press answers at once (120 ms) and lands softly. A hanging site sways once when first seen, 1.4 s. A vote lowers it in 620 ms. Nothing starts hidden, nothing moves without a cause, and reduced motion shows the finished state.

## Words
Short, plain, true. No exclamation marks, no jokes in controls. Name a cause only when the code knows it. An empty place says what will be there and gives one way on.

## Every screen
Light and dark, 390 and 1440 wide, empty, loading, error, offline, 120-letter names, keyboard, visible focus, 44 px targets, 200% text. Body text 4.5:1, large text and controls 3:1. The gradient word is large, and the same words stand in plain text beside it or in the page title.

## Wraps
The weekly and yearly wrap have a second voice: poster letters across the full width, flat blocks of turquoise, blue and ink, the winner's picture standing in front, held by a knot of liquid metal. It is used there and nowhere else.
