# bhau-bot Privacy Policy

_Last updated: 12 December 2026_

bhau-bot is a Reddit Developer Platform (Devvit) app run by the moderators of r/Punebikers. It answers rider questions that have gone unanswered. This policy explains what data the app handles.

## What the app reads

When a post is submitted in a subreddit where bhau-bot is installed, the app reads, through Reddit's official APIs:

- the post's title, body text, link, flair, creation time, and whether it is removed, locked or has comments;
- the titles, flairs, links and short excerpts of other posts made in the same subreddit in the 12 hours before it.

The app does not read private messages, user profiles or voting data.

## What is sent to third parties

To decide whether a post is a genuine question and to write an answer, the app sends the post content listed above to one AI provider chosen by the app operator:

- **Google Gemini API** (default) — [Google's terms](https://ai.google.dev/gemini-api/terms), or
- **OpenAI API** — [OpenAI's policies](https://openai.com/policies).

When the free tier of the Gemini API is used, Google may use submitted content to improve its products, as described in Google's terms above.

Usernames and account IDs are **not** sent. Nothing else is shared, sold or licensed to anyone. bhau-bot does not use Reddit data to train, fine-tune or build any AI model.

## What is stored

In the app's Redis storage on Reddit's platform, bhau-bot keeps:

- a record of whether each post was checked and the outcome (skipped, drafted, replied);
- in test mode, the generated draft answer with the post's title and link, so moderators can review it.

All stored data expires automatically after **30 days**. If a post is deleted, everything stored about it is deleted immediately.

## Comments

In automatic mode, the app posts answers as comments from the bhau-bot app account (never from a user's account). Each comment states that it was written by an AI assistant. Moderators can remove these comments at any time.

## Your choices

Moderators control whether the app is installed and whether it runs in test or automatic mode. If you do not want your post answered, ask the r/Punebikers moderators via modmail, or delete your post (which also deletes the app's stored data about it).

## Contact

Questions about this policy: message the moderators of r/Punebikers via modmail.
