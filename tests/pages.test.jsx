import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AuthPage } from '../src/AuthPage.jsx';
import { ProfilePage } from '../src/ProfilePage.jsx';
import { PublicPortfolioPage } from '../src/PublicPortfolioPage.jsx';
import { SheetsPage } from '../src/SheetsPage.jsx';
import { RichTextInterpreter, replaceEmojiShortcodes, stripMdxBoilerplate } from '../src/RichTextInterpreter.jsx';
import { BUILTIN_SHEETS } from '../src/sheets.mjs';

const SAMPLE_CATEGORIES = [
  {
    id: 'arrays-hashing',
    stage: 1,
    names: { en: 'Arrays & Hashing' },
    descriptions: { en: 'Core array and map patterns' },
    prerequisites: [],
  },
];

const SAMPLE_PROBLEMS = [
  {
    slug: 'two-sum',
    leetcode_id: 1,
    category_id: 'arrays-hashing',
    difficulty: 'Easy',
    translations: { en: { title: 'Two Sum', summary: 'Hash map complement lookup' } },
    approach: { en: 'Hash map complement lookup' },
    complexity: { time: 'O(n)', space: 'O(n)' },
    resources: [],
  },
  {
    slug: 'group-anagrams',
    leetcode_id: 49,
    category_id: 'arrays-hashing',
    difficulty: 'Medium',
    translations: { en: { title: 'Group Anagrams', summary: 'Canonical frequency key' } },
    approach: { en: 'Canonical frequency key' },
    complexity: { time: 'O(nk)', space: 'O(nk)' },
    resources: [],
  },
];

describe('AuthPage', () => {
  it('switches between Sign in and Create account tabs and activates mascot shield on password focus', () => {
    render(<AuthPage mode="login" locale="en" onNavigate={vi.fn()} />);

    expect(screen.getByText('Welcome back to the forge')).toBeInTheDocument();

    const signupTab = screen.getByRole('tab', { name: /create account/i });
    fireEvent.click(signupTab);
    expect(screen.getByText('Ready to sync your journey')).toBeInTheDocument();

    const passwordInput = screen.getByPlaceholderText('••••••••');
    fireEvent.focus(passwordInput);
    expect(screen.getByText('Privacy shield active')).toBeInTheDocument();

    const toggleBtn = screen.getByRole('button', { name: /show password/i });
    fireEvent.click(toggleBtn);
    expect(passwordInput).toHaveAttribute('type', 'text');
  });

  it('renders signed-in summary card when authSession is present', () => {
    const onNavigate = vi.fn();
    render(
      <AuthPage
        mode="login"
        locale="en"
        authSession={{ uid: 'u1', email: 'dev@example.com', displayName: 'Dev User', idToken: 'tok' }}
        onNavigate={onNavigate}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Dev User' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /profile/i }));
    expect(onNavigate).toHaveBeenCalledWith('/profile');
  });
});

describe('ProfilePage', () => {
  it('renders hero KPIs, cloud sync status, and public portfolio controls', () => {
    const onUpdatePortfolioSettings = vi.fn().mockResolvedValue({ handle: 'utkarsh', isPublicProfile: true });
    render(
      <ProfilePage
        problems={SAMPLE_PROBLEMS}
        categories={SAMPLE_CATEGORIES}
        completed={new Set(['two-sum'])}
        bookmarked={new Set(['group-anagrams'])}
        activity={{ '2026-11-28': 1 }}
        streak={3}
        longestStreak={5}
        backendOnline={true}
        authSession={{ uid: 'u1', email: 'dev@example.com', idToken: 'tok' }}
        portfolioSettings={{ handle: 'utkarsh', isPublicProfile: true }}
        onUpdatePortfolioSettings={onUpdatePortfolioSettings}
        locale="en"
        defaultLocale="en"
        onNavigate={vi.fn()}
      />,
    );

    expect(screen.getByText(/dev@example\.com/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /\/u\/utkarsh/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save portfolio/i })).toBeInTheDocument();
  });
});

describe('PublicPortfolioPage', () => {
  it('renders public portfolio preview metrics and handle for /u/me', () => {
    render(
      <PublicPortfolioPage
        handle="me"
        problems={SAMPLE_PROBLEMS}
        completed={new Set(['two-sum'])}
        activity={{ '2026-11-28': 2 }}
        streak={4}
        longestStreak={7}
        linkedProfiles={{ github: { handle: 'octocat', solved: 42 } }}
        locale="en"
        onNavigate={vi.fn()}
      />,
    );

    expect(screen.getByText(/4d/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /@octocat/i })).toBeInTheDocument();
  });
});

describe('SheetsPage', () => {
  it('renders curated sheets and toggles problem completion', () => {
    const toggleComplete = vi.fn();
    const customSheets = [
      {
        ...BUILTIN_SHEETS[0],
        id: 'test-sheet',
        names: { en: 'Test Interview Sheet' },
        descriptions: { en: 'Focused practice set' },
        slugs: ['two-sum', 'group-anagrams'],
      },
    ];

    render(
      <SheetsPage
        sheets={customSheets}
        problems={SAMPLE_PROBLEMS}
        categories={SAMPLE_CATEGORIES}
        languages={['python']}
        plannerConfig={{ defaultWeeks: 4, defaultHours: 8, minWeeks: 1, maxWeeks: 16, minHours: 2, maxHours: 40 }}
        locale="en"
        defaultLocale="en"
        completed={new Set()}
        bookmarked={new Set()}
        notes={{}}
        toggleComplete={toggleComplete}
        toggleBookmark={vi.fn()}
        saveNote={vi.fn()}
        onOpenViewer={vi.fn()}
        onCreateSheet={vi.fn()}
        onDeleteSheet={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );

    expect(screen.getByText('Two Sum')).toBeInTheDocument();
    expect(screen.getByText('Group Anagrams')).toBeInTheDocument();

    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]);
    expect(toggleComplete).toHaveBeenCalledWith('two-sum');
  });
});

describe('RichTextInterpreter emoji shortcodes', () => {
  it('converts GitHub emoji shortcodes like :+1: and :rocket: while preserving inline code', () => {
    expect(replaceEmojiShortcodes('Great job :+1: :rocket: :white_check_mark: :-1:')).toBe('Great job 👍 🚀 ✅ 👎');
    render(<RichTextInterpreter content={'Ship it :+1: `:rocket:` :fire:'} />);
    expect(screen.getByText(/Ship it 👍/)).toBeInTheDocument();
    expect(screen.getByText(':rocket:')).toBeInTheDocument();
  });

  it('strips Docusaurus/MDX ad & course imports and empty Recommended courses sections while preserving code blocks', () => {
    const sample = [
      "import InDocAd from './_components/InDocAd';",
      "import AlgorithmCourses from '../_courses/AlgorithmCourses.md';",
      '',
      '## Array Cheatsheet',
      '',
      '<InDocAd />',
      '',
      'Use two pointers for sorted arrays.',
      '',
      '```js',
      "import { sort } from './utils';",
      '```',
      '',
      '## Recommended courses',
      '',
      '<AlgorithmCourses />',
      '',
      '## Practice questions',
      '',
      '- Two Sum',
    ].join('\n');

    const cleaned = stripMdxBoilerplate(sample);
    expect(cleaned).not.toContain('InDocAd');
    expect(cleaned).not.toContain('AlgorithmCourses');
    expect(cleaned).not.toContain('Recommended courses');
    expect(cleaned).toContain("import { sort } from './utils';");
    expect(cleaned).toContain('## Practice questions');
  });

  it('hides translation bar, Contact info, and License boilerplate for donnemartin/system-design-primer', () => {
    const primerUrl = 'https://github.com/donnemartin/system-design-primer/blob/master/README.md';
    const sample = [
      '[English](https://github.com/donnemartin/system-design-primer/blob/master/README.md) ∙ [日本語](https://github.com/donnemartin/system-design-primer/blob/master/README-ja.md) | [Add Translation](https://github.com/donnemartin/system-design-primer/issues/28)',
      'Help [translate](https://github.com/donnemartin/system-design-primer/blob/master/TRANSLATIONS.md) this guide!',
      '',
      '## System Design Topics',
      'Performance vs scalability.',
      '',
      '## Contact info',
      'Feel free to contact me to discuss any issues, questions, or comments.',
      'My contact info can be found on my [GitHub page](https://github.com/donnemartin).',
      '',
      '## License',
      'I am providing code and resources in this repository to you under an open source license.',
      '```text',
      'Copyright 2017 Donne Martin Creative Commons Attribution 4.0 International License (CC BY 4.0)',
      '```',
    ].join('\n');

    const cleaned = stripMdxBoilerplate(sample, primerUrl);
    expect(cleaned).toContain('## System Design Topics');
    expect(cleaned).toContain('Performance vs scalability.');
    expect(cleaned).not.toContain('Add Translation');
    expect(cleaned).not.toContain('TRANSLATIONS.md');
    expect(cleaned).not.toContain('Contact info');
    expect(cleaned).not.toContain('Feel free to contact me');
    expect(cleaned).not.toContain('## License');
    expect(cleaned).not.toContain('Copyright 2017 Donne Martin');
  });

  it('renders unquoted HTML anchor href attributes as clickable links', () => {
    render(
      <RichTextInterpreter
        content="<a href=https://www.creative-artworks.eu/why-use-a-content-delivery-network-cdn/>Source: Why use a CDN</a>"
      />,
    );
    const link = screen.getByRole('link', { name: 'Source: Why use a CDN' });
    expect(link).toHaveAttribute('href', 'https://www.creative-artworks.eu/why-use-a-content-delivery-network-cdn/');
  });

  it('hides Newsletter, Additional resources, and Contributing sections for ashishps1/awesome-low-level-design', () => {
    const lldUrl = 'https://github.com/ashishps1/awesome-low-level-design/blob/main/README.md';
    const sample = [
      '## Design Problems',
      '- Parking Lot',
      '',
      '## 📩 Newsletter',
      '[AlgoMaster Newsletter](https://blog.algomaster.io/)',
      '',
      '## Additional resources',
      '- [Coursera - Object-Oriented Design](https://www.coursera.org/learn/object-oriented-design)',
      '',
      '## 🤝 Contributing',
      'Contributions are welcome!',
      'If you find this resource helpful, please give it a star and share it with others!',
    ].join('\n');

    const cleaned = stripMdxBoilerplate(sample, lldUrl);
    expect(cleaned).toContain('## Design Problems');
    expect(cleaned).toContain('- Parking Lot');
    expect(cleaned).not.toContain('AlgoMaster Newsletter');
    expect(cleaned).not.toContain('Additional resources');
    expect(cleaned).not.toContain('Contributing');
    expect(cleaned).not.toContain('give it a star');
  });
});
