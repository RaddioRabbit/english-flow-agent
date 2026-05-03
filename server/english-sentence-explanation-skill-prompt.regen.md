# Regenerating the inline SKILL.md copy

`server/english-sentence-explanation-skill-prompt.ts` is an auto-generated TypeScript module that mirrors the body of `.claude/skills/english-sentence-explanation/SKILL.md` (frontmatter stripped). It exists so the Vercel Lambda for `api/sentence-explanation.ts` always has access to the authoritative prompt, even if the runtime cannot read SKILL.md from disk (filesystem layout differences, includeFiles bundling glitches, etc.).

Whenever you edit `.claude/skills/english-sentence-explanation/SKILL.md`, regenerate the inline copy by running this from the project root:

```bash
node -e "
const fs = require('fs');
const content = fs.readFileSync('.claude/skills/english-sentence-explanation/SKILL.md', 'utf-8');
const match = content.match(/^---\\s*\\n[\\s\\S]*?\\n---\\s*\\n([\\s\\S]*)\$/);
const body = (match ? match[1] : content).trim();
const literal = JSON.stringify(body);
const ts = \`// AUTO-GENERATED INLINE COPY of .claude/skills/english-sentence-explanation/SKILL.md (frontmatter stripped).
// This serves as the authoritative prompt baseline when the runtime cannot read SKILL.md from disk
// (e.g., on Vercel Lambda when includeFiles paths are not bundled correctly).
// If you change SKILL.md, regenerate this file with the script in:
//   server/english-sentence-explanation-skill-prompt.regen.md
// Length (chars): \${body.length}

export const ENGLISH_SENTENCE_EXPLANATION_SKILL_PROMPT = \${literal};

export const ENGLISH_SENTENCE_EXPLANATION_SKILL_PROMPT_LENGTH =
  ENGLISH_SENTENCE_EXPLANATION_SKILL_PROMPT.length;
\`;
fs.writeFileSync('server/english-sentence-explanation-skill-prompt.ts', ts);
console.log('Regenerated. Body length:', body.length);
"
```

After regenerating, commit both files together so the on-disk SKILL.md and the inline copy stay in lockstep.
