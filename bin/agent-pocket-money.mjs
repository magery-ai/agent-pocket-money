#!/usr/bin/env node
import { dispatch } from '../src/cli/dispatch.mjs';

process.exitCode = await dispatch(process.argv.slice(2));
