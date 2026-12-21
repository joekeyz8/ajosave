# [short title of solved problem and solution]

- Status: [proposed | rejected | accepted | deprecated | superseded by [ADR-000X](000x-example.md)]
- Deciders: [list everyone involved in the decision]
- Date: [YYYY-MM-DD]
- Technical Story: [description | ticket/issue URL]

## Context and Problem Statement

[Describe the context and problem statement, e.g., in free form using two to three sentences. You may want to articulate the problem in form of a question.]

## Decision Drivers

- [driver 1, e.g., a force, facing concern, ...]
- [driver 2, e.g., a force, facing concern, ...]
- ...

## Considered Options

- [option 1]
- [option 2]
- [option 3]
- ...

## Decision Outcome

Chosen option: "[option 1]", because [justification, e.g., only option which meets k.o. criterion decision driver | which resolves force force | ... | comes out best (see below)].

### Positive Consequences

- [e.g., improvement of quality attribute satisfaction, follow-up decisions required, ...]
- ...

### Negative Consequences

- [e.g., compromising quality attribute, follow-up decisions required, ...]
- ...

## Pros and Cons of the Options

### [option 1]

[example | description | pointer to more information | ...]

- Good, because [argument a]
- Good, because [argument b]
- Bad, because [argument c]
- ...

### [option 2]

[example | description | pointer to more information | ...]

- Good, because [argument a]
- Good, because [argument b]
- Bad, because [argument c]
- ...

### [option 3]

[example | description | pointer to more information | ...]

- Good, because [argument a]
- Good, because [argument b]
- Bad, because [argument c]
- ...

## Links

- [Link type] [Link to ADR]
- ...

---

## Usage

This template follows the [MADR](https://adr.github.io/madr/) (Markdown Any Decision Records) format.

To create a new ADR:

1. Copy this file to `docs/adr/NNNN-short-title.md`, where `NNNN` is the next sequential four-digit number (e.g. `0006-use-redis-for-caching.md`) and `short-title` is a kebab-case summary of the decision.
2. Replace the bracketed placeholders with your content and remove any sections that do not apply.
3. Set the `Status` to `proposed` while the decision is under discussion; change it to `accepted` once agreed.
4. If a later ADR replaces this one, update its `Status` to `superseded by [ADR-NNNN](NNNN-short-title.md)`.
5. Add a link to the new ADR in the ADR index in `README.md`.