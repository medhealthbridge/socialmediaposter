"""The emails, for the review page.
    python3 review/emails.py <first emails.txt> <weekly emails.txt> <site folder>
Makes emails.json: [{h: heading, when, sub, body}], in the order they're sent. The text files stay the original.
"""
import json, re, sys

first, weekly, site = sys.argv[1:4]


def split(path):
    parts = re.split(r'^==== (.+?) ====\n', open(path, encoding='utf-8').read(), flags=re.M)[1:]
    for head, text in zip(parts[::2], parts[1::2]):
        subject, body = re.fullmatch(r'Subject: ([^\n]+)\n\n(.+)', text.strip(), flags=re.S).groups()
        yield head, subject, body


rows, buyers = [], []
for head, subject, body in split(first):
    n = re.match(r'(\d+)\. (.+)', head)
    when = (n[2] if n else head).capitalize()
    (rows if n else buyers).append({'h': 'The first two weeks' if n else 'For people who bought the kit', 'when': when if n else 'A week later', 'sub': subject, 'body': body})
for head, subject, body in split(weekly):
    week, day, _ = head.split(' | ')
    rows.append({'h': day.split()[0], 'w': int(week.split()[1]), 'when': day, 'sub': subject, 'body': body})
with open(f'{site}/emails.json', 'w', encoding='utf-8') as f:
    json.dump(rows + buyers, f, ensure_ascii=False, separators=(',', ':'))
print(f'{len(rows) + len(buyers)} emails')
