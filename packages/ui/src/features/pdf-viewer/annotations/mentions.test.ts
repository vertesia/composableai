import { describe, expect, it } from 'vitest';
import { mentionQueryAt, mentionsIn, textParts } from './mentions.js';

const ann = { user: 'u1', name: 'Ann' };
const annLee = { user: 'u2', name: 'Ann Lee' };

describe('textParts', () => {
    it('finds the names, the longest first', () => {
        expect(textParts('@Ann Lee and @Ann, not @Bob', [ann, annLee])).toEqual([
            { text: '@Ann Lee', isMention: true },
            { text: ' and ', isMention: false },
            { text: '@Ann', isMention: true },
            { text: ', not @Bob', isMention: false },
        ]);
        expect(textParts('Hello')).toEqual([{ text: 'Hello', isMention: false }]);
    });

    it('does not find a name in a longer word', () => {
        for (const text of ['@Anna', '@Anné', '@Ann\u0301', '@Ann2'])
            expect(textParts(text, [ann]), text).toHaveLength(1);
        expect(textParts('contact@Ann.example', [ann])).toHaveLength(1);
        for (const text of ['@Ann.', '@Ann, yes', '@Ann-Marie']) expect(mentionsIn(text, [ann]), text).toEqual([ann]);
    });

    it('finds a name in a script without spaces', () => {
        const mentions = [{ user: 'u4', name: '田中' }];
        expect(mentionsIn('田中さん、@田中さんに聞いて', mentions)).toEqual(mentions);
        expect(mentionQueryAt('これは@田', 5, [])).toEqual({ start: 3, text: '田' });
        expect(mentionQueryAt('@田中さん', 5, mentions)).toBeUndefined();
    });

    it('finds a name after an emoji or a decomposed kana', () => {
        for (const before of ['\u26a0\ufe0f', '\u2764\ufe0f', '\u304b\u3099']) {
            expect(mentionsIn(`${before}@Ann`, [ann]), before).toEqual([ann]);
            expect(mentionQueryAt(`${before}@An`, 5, []), before).toEqual({ start: 2, text: 'An' });
        }
    });

    it('takes a name as it is written', () => {
        const name = 'J. (Jo) O+Neil';
        expect(textParts(`@${name}`, [{ user: 'u', name }])).toEqual([{ text: `@${name}`, isMention: true }]);
        expect(textParts('@Jx (Jo) O+Neil', [{ user: 'u', name }])).toHaveLength(1);
    });
});

describe('mentionsIn', () => {
    it('keeps those that the text still has', () => {
        expect(mentionsIn('@Ann Lee', [ann, annLee])).toEqual([annLee]);
        expect(mentionsIn('@Ann @Ann Lee @Ann', [ann, annLee])).toEqual([ann, annLee]);
        expect(mentionsIn('Ann', [ann])).toEqual([]);
    });

    it('takes the last one chosen of two people with the same name', () => {
        const other = { user: 'u3', name: 'Ann' };
        expect(mentionsIn('@Ann', [ann, other])).toEqual([other]);
        expect(mentionsIn('@Ann and @Ann', [ann, other])).toEqual([ann, other]);
    });
});

describe('mentionQueryAt', () => {
    const at = (text: string, caret = text.length) => mentionQueryAt(text, caret, [ann]);

    it('is what follows an @ at the start of a word', () => {
        expect(at('@')).toEqual({ start: 0, text: '' });
        expect(at('Ask (@Jane D')).toEqual({ start: 5, text: 'Jane D' });
        expect(at('@Jane Doe', 3)).toEqual({ start: 0, text: 'Ja' });
        expect(at('@Ann @b')).toEqual({ start: 5, text: 'b' });
    });

    it('goes on with a longer name than one that was chosen', () => {
        for (const text of ['@Ann', '@Anna', '@Annika B']) {
            expect(at(text), text).toEqual({ start: 0, text: text.slice(1) });
        }
    });

    it('is not an email, a finished name or another line', () => {
        for (const text of ['', 'Ask', 'jane@example', '@ ', '@Jane\n', '@Ann ', '@Ann, please']) {
            expect(at(text), text).toBeUndefined();
        }
        expect(at('@Jane', 0)).toBeUndefined();
    });
});
