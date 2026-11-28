# Join-gate wire fixtures

A content-identical copy (re-indented by this repo's Prettier) of play-api's
`contracts/startup-v1.json` (dicechess-play-api#334, the
"Games by link" page of its contributor docs). play-api's `StartupWireSuite` checks the same file
against its production codecs, so it is the authority on the shapes of `CreateGameResponse.startup`,
`PublicGameState.startup` and the `Abort` command. Refresh it from play-api when the contract
changes; never edit it here.
