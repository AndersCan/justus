---
"@justus/web": patch
---

Picking a photo or video again while the Undo bar of its delete still shows takes the delete back: the item shows again, its Undo bar goes, and nothing is deleted. Before, the app said it was already in the album and then deleted it. A pick made while a delete runs is added after it, and a delete whose Undo bar closes while photos are being added is sent once they are in.
