# @johnhenry/iteration: documentation

This module implements a number of asynchronous iterator building blocks inspired by constructs from [Python](https://docs.python.org/3/library/itertools.html), APL, Haskell, and SML. Each has been recast in a form suitable for JavaScript.

The module standardizes a core set of fast, memory efficient tools that are useful by themselves or in combination. Together, they form an “iterator algebra” making it possible to construct specialized tools succinctly and efficiently in pure JavaScript.

Most pages below are placeholders (a title and a link back); the written ones are marked.
The package [readme](../readme.md) is the main guide.

- [Installation and Usage](./installation-usage.md) - written: `import` and `require`.
- [Migrating to 0.2.0](./migration/0.2.0.md) - written: every breaking change since 0.1.1, with before and after.
- [Tutorials](./tutorials.md)
  - [Transform strings](./tutorial/strings.md) (placeholder)
  - [Transform number sequences](./tutorial/numbers.md) (placeholder)
  - [Pause output](./tutorial/pause.md) (placeholder)
  - [User input](./tutorial/input.md) (placeholder)
  - [Send output to multiple destinations with tee](./tutorial/tee.md) - written
- [How To Guides](./how-to.md)
  - [Create a guessing game with AsyncChannel](./how-to/guessing-game.md) (placeholder)
  - [Creating your own transducers](./how-to/creating-your-own-transducers.md) (placeholder)
- Discussions
  - [Writing Programs with Asynchronous Iterators](./discussion/writing-programs.md) (placeholder)
  - [Transforming data with Asynchronous Transducers](./discussion/transforming-data.md) (placeholder)
  - [Synchronous Counterparts](./discussion/synchronous-counterparts.md) (placeholder)
  - [Comparison to Python's Itertools Library](./discussion/python-itertools.md) - written
  - [Vocabulary: chunk, window, partition, scan](./discussion/vocabulary.md) - written
- [Reference](./reference.md) - generated from the JSDoc by `npm run docs` (a test fails when it is stale)
