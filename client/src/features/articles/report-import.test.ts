import { describe, it, expect } from 'vitest'
import { transcript } from './composables/useReportImport'
describe('report transcripts', () => {
  it('keeps speakers and code blocks in order', () => {
    const parsed = transcript('User: prompt\nClaude: one\n~~~\nUser: text inside code\n~~~\nYou: question\nAssistant: two')
    expect(parsed.map((m) => m.speaker)).toEqual(['User', 'Claude', 'You', 'Assistant'])
    expect(parsed.filter((m) => m.assistant).map((m) => m.body)).toEqual(['one\n~~~\nUser: text inside code\n~~~', 'two'])
  })
  it('accepts a messages array and rejects malformed exports', () => {
    expect(transcript('{"messages":[{"role":"assistant","content":"Saved"}]}')).toEqual([{ speaker: 'assistant', body: 'Saved', assistant: true }])
    expect(transcript('[{"role":"user","content":123}]')).toEqual([])
  })
})
