import { assert, describe, it } from '@effect/vitest';

import { ALL_AGENT_LAUNCH_TARGETS, isLaunchTargetEnabled } from './agentLaunchTarget.ts';

const MOUNTED_AGENT_LAUNCH_TARGETS = () => ALL_AGENT_LAUNCH_TARGETS.filter(isLaunchTargetEnabled);

declare const process: {
  env: {
    [key: string]: string | undefined;
    HOA_ANTIGRAVITY_BETA?: string;
    HOA_CURSOR_BETA?: string;
    HOA_MOCK_ACP?: string;
  };
};

describe('isLaunchTargetEnabled', () => {
  it('always enables non-beta launch targets', () => {
    assert.isTrue(isLaunchTargetEnabled('codex-acp'));
    assert.isTrue(isLaunchTargetEnabled('claude-agent-acp'));
  });

  it('enables antigravity-acp only when HOA_ANTIGRAVITY_BETA is true', () => {
    const prev = process.env.HOA_ANTIGRAVITY_BETA;
    try {
      process.env.HOA_ANTIGRAVITY_BETA = 'true';
      assert.isTrue(isLaunchTargetEnabled('antigravity-acp'));
      process.env.HOA_ANTIGRAVITY_BETA = 'false';
      assert.isFalse(isLaunchTargetEnabled('antigravity-acp'));
      delete process.env.HOA_ANTIGRAVITY_BETA;
      assert.isFalse(isLaunchTargetEnabled('antigravity-acp'));
    } finally {
      if (prev === undefined) {
        delete process.env.HOA_ANTIGRAVITY_BETA;
      } else {
        process.env.HOA_ANTIGRAVITY_BETA = prev;
      }
    }
  });

  it('enables cursor-acp only when HOA_CURSOR_BETA is true', () => {
    const prev = process.env.HOA_CURSOR_BETA;
    try {
      process.env.HOA_CURSOR_BETA = 'true';
      assert.isTrue(isLaunchTargetEnabled('cursor-acp'));
      process.env.HOA_CURSOR_BETA = '';
      assert.isFalse(isLaunchTargetEnabled('cursor-acp'));
      delete process.env.HOA_CURSOR_BETA;
      assert.isFalse(isLaunchTargetEnabled('cursor-acp'));
    } finally {
      if (prev === undefined) {
        delete process.env.HOA_CURSOR_BETA;
      } else {
        process.env.HOA_CURSOR_BETA = prev;
      }
    }
  });

  it('enables mock-acp only when the compile-time HOA_MOCK_ACP flag is true', () => {
    const prev = process.env.HOA_MOCK_ACP;
    try {
      process.env.HOA_MOCK_ACP = 'true';
      assert.isTrue(isLaunchTargetEnabled('mock-acp'));
      assert.include(MOUNTED_AGENT_LAUNCH_TARGETS(), 'mock-acp');
      process.env.HOA_MOCK_ACP = '';
      assert.isFalse(isLaunchTargetEnabled('mock-acp'));
      assert.notInclude(MOUNTED_AGENT_LAUNCH_TARGETS(), 'mock-acp');
      delete process.env.HOA_MOCK_ACP;
      assert.isFalse(isLaunchTargetEnabled('mock-acp'));
    } finally {
      if (prev === undefined) {
        delete process.env.HOA_MOCK_ACP;
      } else {
        process.env.HOA_MOCK_ACP = prev;
      }
    }
  });
});
