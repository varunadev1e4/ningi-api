import Anthropic from '@anthropic-ai/sdk'

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

/**
 * Summarize a list of chat messages from a Sky Room.
 * Uses Claude Haiku — fast and cheap (~$0.25 per 1M input tokens).
 *
 * @param {Array} messages  - Array of { username, content, created_at }
 * @param {string} roomUrl  - The room's display URL (for context)
 * @returns {string}        - Summary text
 */
export async function summarizeRoom(messages, roomUrl) {
  if (!messages || messages.length === 0) {
    throw new Error('No messages to summarize')
  }

  // Format messages for the prompt
  const chatLog = messages
    .map(m => `[${m.users?.username || 'Unknown'}]: ${m.content}`)
    .join('\n')

  const prompt = `You are summarizing a public chat room conversation that happened on the webpage: ${roomUrl}

Here is the conversation (${messages.length} messages):

${chatLog}

Write a concise summary (3-5 sentences) covering:
1. What topics were discussed
2. Any notable points, links, or opinions shared
3. The overall tone of the conversation

Be neutral and factual. Do not use bullet points. Write in plain prose.`

  const response = await client.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 500,
    messages: [{ role: 'user', content: prompt }],
  })

  return response.content[0].text.trim()
}
