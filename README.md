# bhau-bot

bhau-bot is a moderator tool for **r/Punebikers**, a motorcycle riding community in Pune, India. It answers genuine rider questions that nobody has replied to, so new members are not left waiting.

## What it does

1. When a new post is submitted, bhau-bot schedules a check **2 hours later**.
2. At that check it skips the post if it:
   - has been removed, deleted, spam-filtered or locked,
   - has an excluded flair (for example Buy/Sell/Rent, ride recaps, Looking for riders, Mod Post, NSFW), or
   - already has comments (AutoModerator's don't count). Exception: if every comment just asks the same question and none answers it, the bot still replies.
3. Otherwise it sends the post's title, body and flair, plus the titles of posts from the previous 12 hours, to an AI model (Google Gemini by default, OpenAI optional). The AI decides whether the post is a genuine question. If it is not, or the AI is less than 80% confident, the post is skipped.
4. For a genuine question it writes a short, practical answer focused on Pune and Indian riding conditions. Where useful it links a similar recent post, a Google Maps search, or the community's routes list. Every answer ends with a note that it was written by an AI assistant.
5. It checks the post once more (still no comments, not removed or locked), then:
   - **Test mode (default):** saves the answer as a draft for moderators. Nothing is posted.
   - **Automatic mode:** posts the answer as a comment from the bhau-bot app account.

bhau-bot never replies to the same post twice and never replies to comments.

## Moderator controls

- **Reply mode** (subreddit setting): *Test only* or *Automatic replies*. Starts in test mode.
- **bhau-bot: view recent drafts** (subreddit menu): shows the newest drafts.
- **bhau-bot: view draft for this post** (post menu): shows a post's draft. A moderator can edit it and choose to post it.
- **bhau-bot: check this post now** (post menu): runs the check immediately instead of waiting 2 hours.
- **bhau-bot: test AI connection** (subreddit menu): checks that the AI service is reachable.
- **Mop comments / Mop post comments**: bulk remove or lock comments (from the original mod tool template).

Recommended setup: install, leave it in test mode for a few days, review drafts, then switch to automatic.

## Data

- Sent to the AI provider: the post's title, body, flair and link, and titles and short excerpts of other posts from the last 12 hours in the same subreddit. No usernames are sent.
- Stored in the app's Redis: whether each post was checked and the outcome, and test-mode drafts (post title, link and the generated answer). All of this expires after 30 days and is deleted straight away if the post is deleted.
- bhau-bot itself never uses Reddit data to train AI models.

## Settings for the app developer

Global settings: AI provider, Gemini/OpenAI API keys (secret) and model names. Set keys with `npx devvit settings set geminiApiKey`.
