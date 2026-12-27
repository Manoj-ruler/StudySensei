// Original fixture facts with unambiguous labels. Avoid testing model memorization.
export const corpus = [
    [
        'The Larch scheduler allocates a quantum of 37 milliseconds to each runnable process.',
        'How many milliseconds is the Larch scheduler quantum?',
        '37',
    ],
    [
        'The Copper paging simulator uses exactly 13 page frames in the default exercise.',
        'How many frames are in the default Copper paging exercise?',
        '13',
    ],
    [
        'In the Finch network lab the router queue capacity is 92 packets.',
        'What is the packet limit of the Finch router queue?',
        '92',
    ],
    [
        'Each Indigo filesystem block occupies 28 kilobytes in the lab image.',
        'How many kilobytes does an Indigo block occupy?',
        '28',
    ],
    [
        'An Olive worker may accept 61 tasks in one scheduling round.',
        'How many tasks can an Olive worker accept per round?',
        '61',
    ],
    ['The Cobalt cache uses 17 sets for this exercise.', 'How many sets does the Cobalt cache have?', '17'],
    [
        'The Birch database checkpoint interval is 43 seconds.',
        'How often in seconds is the Birch database checkpoint taken?',
        '43',
    ],
    [
        'The Juniper client retries failed writes after 86 milliseconds.',
        'How many milliseconds does Juniper wait before retrying a write?',
        '86',
    ],
] as const
