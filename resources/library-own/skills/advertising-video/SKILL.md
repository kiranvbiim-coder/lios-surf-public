---
name: advertising-video
description: Make a short advertising video from moving text and the person's own pictures, for a product, a shop, an offer or an event. Use only when the person asks for an advert, a promo, a teaser or a video to advertise something; never start or offer it by yourself.
---

# Advertising video

The result: one video file in the project folder, 15 to 30 seconds, with the page it was made from beside it so that a word can be changed and recorded again.

## Ask once, all together
What is advertised, to whom, the one thing they should do after watching, where it is shown (upright 1080x1920 for reels, square, or wide 1920x1080), and their pictures or logo if they have them. Missing answers: take the plainest and say which you took.

## Words first
1. Write the lines of the video, one short line to a screen: a hook, what it is, why it is good, what to do. Show them and wait for a yes before building.
2. Every claim comes from the person or from their own files. No invented numbers, prices, reviews, names of customers, awards or "best". A claim they cannot show is left out, and you say so.

## Build and record
1. One HTML page with the text and pictures, moving by CSS animations on one timeline; large type, strong contrast, one idea on the screen at a time, nothing near the edges.
2. Only the person's pictures, or plain shapes and colour. No pictures, music, logos or fonts taken from the net without their yes and a licence you name.
3. Record it in the hidden browser at the chosen size (`browser.open({ name, url, app: "own" })`, `tab.recordStart(path)`, wait the length of the video, `tab.recordStop()`). The video needs ffmpeg: see the recipe record-website, step 4. Without it: give the page, say it plays in any browser, and that there is no video file and why.
4. Look at three moments of the result (start, middle, end). Cut-off or unreadable text: fix and record again.

## Give it to them
The video by its path first, then the lines it says, and what to change if they want it shorter or in another shape. Never post, upload or send it.
