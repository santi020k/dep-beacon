#!/usr/bin/env node
'use strict'

// pnpm links the CLI during workspace installation, before the server is built.
require('../dist/server.cjs')
