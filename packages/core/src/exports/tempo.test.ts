import { expect, test } from 'vitest'

import * as tempo from './tempo.js'

test('exports', () => {
  expect(Object.keys(tempo)).toMatchInlineSnapshot(`
    [
      "Actions",
      "AccountUnavailableError",
      "SignInIncompleteError",
      "SignInRequiredError",
      "StoreRequiredError",
      "tempoId",
    ]
  `)
})
