---
name: check-website
description: Check a website for faults and speed and report them in plain words, with pictures in computer and phone size. Use when the person asks to check, review, test or audit a website, theirs or one they name.
---

# Check my website

The result: a short report in the project folder, pictures of the pages in computer and phone size, and a list of faults, worst first, each with where it is and how to mend it.

## How
1. Name the address and say what you will look at. Only the person's own site, or a public page: no signing in without their yes.
2. In the hidden browser (`browser.open({ name, url, app: "own" })`), for the start page and up to six pages linked from it: a picture at 1440x900 and at 390x844 (`tab.emulate({ viewport: { width: 390, height: 844, isMobile: true, hasTouch: true } })`).
3. Look and note only what you saw: text cut off or overlapping, sideways scrolling on a phone, buttons too small to press, links that lead nowhere (request each once), pictures without a description, weak contrast, spelling, missing page title and description, errors in the console.
4. Speed: for each page the time until it is loaded, the number of requests and the megabytes, from `performance` in the page. Say that this was measured once, from this computer.
5. Look only. Never send a form, never buy, sign up or log in, never test how it holds against attacks or many visitors.

## The report
Three lines first: the state of the site and the two things to mend first. Then the list: fault, page, picture, how to mend. What you did not check is named (other browsers, real phones, signed-in pages). A clean page is said to be clean; faults are not made up to fill the list.
