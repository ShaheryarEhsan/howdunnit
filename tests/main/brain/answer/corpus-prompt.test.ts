import { describe, expect, it } from 'vitest';
import { buildAnswerRequest, RULES_LABELLED, RULES_NATIVE } from '../../../../src/main/brain/answer/prompt';
import {
  PLANNER_INSTRUCTIONS,
  pageInstructions,
  systemInstructions,
} from '../../../../src/main/brain/understand/prompts';
import { profileOf } from '../../../../src/shared/project-profiles';
import type { Evidence } from '../../../../src/main/brain/retrieve/evidence';

const evidence = (): Evidence => ({ documents: [], references: {}, totalChars: 0 });

describe('codebase prompts stay byte-for-byte the same', () => {
  it('keeps the answer briefs unchanged when the project is a codebase', () => {
    const labelled = buildAnswerRequest({
      question: 'How does the queue work?',
      evidence: evidence(),
      model: 'm',
      maxTokens: 100,
      nativeCitations: false,
      projectType: 'codebase',
    });
    const native = buildAnswerRequest({
      question: 'How does the queue work?',
      evidence: evidence(),
      model: 'm',
      maxTokens: 100,
      nativeCitations: true,
      projectType: 'codebase',
    });
    expect(labelled.system[0].text).toBe(RULES_LABELLED);
    expect(native.system[0].text).toBe(RULES_NATIVE);
  });

  it('keeps the map, page and overview instructions unchanged for a codebase', () => {
    expect(profileOf('codebase').prompts.mapSystem).toBe(PLANNER_INSTRUCTIONS);
    expect(profileOf('codebase').prompts.pageSystem).toBe(pageInstructions());
    expect(profileOf('codebase').prompts.overviewSystem).toBe(systemInstructions());
  });
});

describe('corpus prompts', () => {
  it('uses the research profile wording for claims, method and citations', () => {
    const p = profileOf('research').prompts;
    expect(p.mapSystem).not.toBe(PLANNER_INSTRUCTIONS);
    expect(`${p.answerRole} ${p.mapSystem} ${p.pageSystem}`.toLowerCase()).toMatch(/claim|method|citation/);
  });

  it('uses presentation wording for narrative, slides and takeaways', () => {
    const text = Object.values(profileOf('presentation').prompts).join(' ').toLowerCase();
    expect(text).toMatch(/slide|takeaway|narrative|objection/);
  });

  it('uses documents wording for topics, policies and tables', () => {
    const text = Object.values(profileOf('documents').prompts).join(' ').toLowerCase();
    expect(text).toMatch(/topic|polic|table/);
  });
});
