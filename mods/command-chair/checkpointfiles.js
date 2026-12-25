// The part of checkpoints that looks at and replaces real files, in Perl: one process can then
// check each file the moment before touching it.

export const PERL = String.raw`
cat > "$tmp/files.pl" <<'PL'
use strict; use warnings;
use Cwd ();
use Time::HiRes ();
use Fcntl qw(O_WRONLY O_CREAT O_EXCL);
my ($what, $tmp) = @ARGV;
$/ = "\0";
sub records { open my $in, "<:raw", "$tmp/$_[0]" or return (); my @all = <$in>; chomp @all; @all }
sub out { open my $to, ">:raw", "$tmp/$_[0]" or die "Cannot write a list.\n"; $to }
sub named { my %m; for (records($_[0])) { my ($perm, $name) = split / /, $_, 2; $m{$name} = $perm } %m }
sub parents { my $p = shift; my @all; unshift @all, $p while $p =~ s{/[^/]*$}{}; @all }
sub sig { my @s = Time::HiRes::lstat($_[0]) or return; sprintf "%d %d %.9f %.9f %o %d", @s[1, 7, 9, 10, 2, 3] }
sub unchanged { my ($a, $b) = @_; s/ \d+$// for $a, $b; $a eq $b }

# Whether the disk spells each part of a name just so, rather than in another case.
my %entries;
sub exact {
  for my $at (parents($_[0]), $_[0]) {
    my ($in, $name) = $at =~ m{\A(?:(.*)/)?([^/]+)\z}s;
    $in //= ".";
    $entries{$in} //= do { opendir my $d, $in or die "Cannot read the folder $in.\n"; +{ map { $_ => 1 } readdir $d } };
    return 0 unless $entries{$in}{$name};
  }
  1;
}

# Untracked files that others can't read are not for a checkpoint.
if ($what eq "private") {
  my ($open, $shut) = (out("open"), out("private"));
  my %closed;
  for my $path (records("others")) {
    my $hidden = 0;
    if ($path !~ m{/$}) {
      $hidden = 1 if !-l $path && -f _ && !((lstat $path)[2] & 044);
      for my $folder (parents($path)) {
        $closed{$folder} //= ((lstat $folder)[2] & 011) ? 0 : 1;
        $hidden ||= $closed{$folder};
      }
    }
    print {$hidden ? $shut : $open} "$path\0";
  }
  exit;
}

# Taken before anything is read, so a later write shows.
if ($what eq "look") {
  my ($seen, $sizes, $links, $folders) = (out("seen"), out("sizes"), out("link-modes"), out("folders"));
  # Git can list one file under two spellings. It's saved once, as the disk has it.
  my (%at, %twice);
  for my $path (map { records($_) } "regular", "links") { my @s = lstat $path or next; push @{$at{$s[1]}}, [$path, $s[3]] }
  for my $names (grep { @$_ > 1 } values %at) {
    my @odd = grep { !exact($_) } map { $_->[0] } @$names;
    my $links = $names->[0][1];
    shift @odd if $links == 1 && @odd == @$names;
    if ($links == 1 || @$names - @odd == $links) { $twice{$_} = 1 for @odd }
  }
  my %done;
  for my $list ("regular", "links") {
    my @paths = grep { !$twice{$_} } records($list);
    my $once = out($list);
    print $once map { "$_\0" } @paths;
    close $once or die "Cannot write a list.\n";
    for my $path (@paths) {
      my @s = Time::HiRes::lstat($path) or die "$path changed while it was being saved.\n";
      print $seen "$path\0", sig($path), "\0";
      my $perm = sprintf "%o", $s[2] & 07777;
      if ($list eq "regular") { print $sizes "$perm $s[7]\n" } else { print $links "$perm $path\0" }
      for my $folder (parents($path)) {
        print $folders sprintf("%o", (lstat $folder)[2] & 07777), " $folder\0" unless $done{$folder}++;
      }
    }
  }
  exit;
}

my %seen = records("seen");
my %before = records("then-seen");
# The very file the checkpoint saw, untouched since. Told without reading it.
sub same { my $is = sig($_[0]); defined $is && defined $before{$_[0]} && unchanged($is, $before{$_[0]}) }

# On a disk that folds case, a name going away can be the same file as one that is to be there:
# that one is written again, under its own name.
if ($what eq "aliases") {
  my %going;
  my @delete = records("delete");
  push @{$going{(split / /, $seen{$_} // "none")[0]}}, $_ for @delete;
  my $aliases = out("aliases");
  for my $path (@delete ? map { (split /\t/, $_, 2)[1] } records("then-tree") : ()) {
    my $is = $seen{$path} // sig($path) // next;
    my $gone = $going{(split / /, $is)[0]} or next;
    print $aliases "$path\0" if !exact($path) || grep { !exact($_) } @$gone;
  }
  exit;
}

# The old index must not take in a file that nobody tracks now and whose content isn't saved.
if ($what eq "tracked") {
  my %now = map { ((split /\t/, $_, 2)[1] => 1) } records("staged");
  # By inode: a name may differ in case only. Not when the file has more names than one.
  my %saved = map { ((split / /, $_)[0] => 1) } values %seen;
  for my $path (map { s{^\d/}{}r } records("then-staged")) {
    next if $now{$path} || grep { -l $_ } parents($path);
    my $is = sig($path);
    next if !defined $is || (!-l $path && -d _) || $seen{$path} || same($path);
    my ($inode, $links) = (split / /, $is)[0, 5];
    next if $links == 1 && $saved{$inode};
    die "Going back would track $path again, with what's in it now. Move it aside first.\n";
  }
  exit;
}

# The ignore files as they will be, alone in a folder. None is made when no rules change.
if ($what eq "rules") {
  my @shared = @ARGV[2, 3];
  my %new = map { my ($about, $path) = split /\t/, $_, 2; ($path => $about) } records("entries");
  my %gone = map { $_ => 1 } records("delete");
  my @touched = (keys %new, keys %gone);
  # A shared file can be in the checkout under any name or link: told by where it ends up.
  my %at;
  for (sort { (-l $b ? 1 : 0) <=> (-l $a ? 1 : 0) } @touched) { my @s = stat $_ or next; $at{"$s[0] $s[1]"} = $_ }
  my @changed = map { my @s = length $_ ? stat $_ : (); @s ? $at{"$s[0] $s[1]"} : undef } @shared;
  # Where a link leads can change too. Then nothing is known, and those rules count for nothing.
  my %link = map { my @s = lstat $_; ("$s[0] $s[1]" => 1) } grep { -l $_ } @touched;
  my $moves = sub {
    my @todo = split m{/}, $_[0] =~ m{^/} ? $_[0] : Cwd::getcwd() . "/$_[0]";
    my ($at, $hops) = ("", 0);
    while (defined(my $part = shift @todo)) {
      next if $part eq "" || $part eq ".";
      if ($part eq "..") { $at =~ s{/[^/]*\z}{}; next }
      if (!-l "$at/$part") { $at .= "/$part"; next }
      my @s = lstat "$at/$part";
      return 1 if $link{"$s[0] $s[1]"} || $hops++ > 40;
      my $to = readlink "$at/$part";
      $at = "" if $to =~ m{^/};
      unshift @todo, split m{/}, $to;
    }
    0;
  };
  my @moved = map { %link && length $_ ? $moves->($_) : 0 } @shared;
  my $rule = qr{(^|/)\.gitignore\z}i;
  exit unless grep { defined $_ } @changed or grep { $_ } @moved or grep { $_ =~ $rule } @touched;

  my $text = sub {
    my $path = shift;
    my $in;
    if ($new{$path}) {
      my ($mode, $sha) = split / /, $new{$path};
      return "" if $mode eq "120000";
      open $in, "-|", "git", "cat-file", "blob", $sha or die "The checkpoint lacks $path.\n";
    } else {
      return "" if $gone{$path} || !-f $path || !open $in, "<:raw", $path;
    }
    local $/;
    my $all = <$in> // "";
    close $in or die "Cannot check ignore rules.\n";
    $all;
  };
  my $write = sub { my $to = out($_[0]); print $to $_[1]; close $to or die "Cannot check ignore rules.\n" };
  mkdir "$tmp/$_" or die "Cannot check ignore rules.\n" for "rules", "rules/.git", "rules/.git/info";
  for (["rules-shared", 0], ["rules/.git/info/exclude", 1]) {
    my ($to, $i) = @$_;
    $write->($to, $moved[$i] ? "" : $text->($changed[$i] // $shared[$i]));
  }
  my %all = map { $_ => 1 } grep { $_ =~ $rule } records("regular"), records("ignored"), keys %new;
  for my $path (sort keys %all) {
    next if !$new{$path} && ($gone{$path} || -l $path);
    mkdir "$tmp/rules/$_" for parents($path);
    $write->("rules/$path", $text->($path));
  }
  exit;
}

if ($what eq "uncovered") {
  my %still = map { $_ => 1 } records("still");
  my %folder = map { $_ => 1 } records("hidden-folders");
  my ($all, %names) = (out("uncovered"));
  # One that Git could see at the checkpoint too, and hasn't changed since, is no news.
  for my $path (grep { !$still{$_} && !same($_) } records("hidden")) {
    print $all "$path\0";
    my ($folder) = grep { $folder{$_} } parents($path);
    $names{defined $folder ? "$folder/" : $path} = 1;
  }
  # Single files first: a secret is more likely one than a folder of packages.
  my $names = out("uncovered-names");
  print $names join "\0", sort { ($a =~ m{/\z}) <=> ($b =~ m{/\z}) || $a cmp $b } keys %names;
  exit;
}

# A change of mode alone is a new file too: never a chmod of one that may have other names.
if ($what eq "modes") {
  my (%then, %now);
  for (["then-tree", \%then], ["now-tree", \%now]) {
    my ($list, $into) = @$_;
    for (records($list)) { my ($about, $path) = split /\t/, $_, 2; my ($mode, undef, $sha) = split / /, $about; $into->{$path} = "$mode $sha" }
  }
  my %was = named("then-modes");
  my %is = named("modes");
  my %writing = map { my ($about, $path) = split /\t/, $_, 2; ($path => $about) } records("entries");
  my %alias = map { $_ => 1 } records("aliases");
  my $add = out("more");
  for my $path (sort keys %then) {
    if ($alias{$path} && !$writing{$path}) { print $add "$then{$path}\t$path\0"; next }
    next unless exists $now{$path};
    next unless $writing{$path} || (defined $was{$path} && defined $is{$path} && $was{$path} ne $is{$path});
    next unless (split / /, $then{$path})[1] eq (split / /, $now{$path})[1];
    die "$path has other hard links and only its mode differs. Move it aside first.\n"
      if ((lstat $path)[3] // 1) > 1;
    print $add "$then{$path}\t$path\0" unless $writing{$path};
  }
  exit;
}

sub stop { die "$_[0] changed while going back. Nothing more was touched.\n" }
my %perms = named("then-modes");
my %folder = named("then-folders");
my %made;
# Folders made again stay shut until all is written, or it stops.
END { for (sort { $b cmp $a } keys %made) { chmod defined $folder{$_} ? oct($folder{$_}) : 0777 & ~umask, $_ } }
# Its last words may have no reader left. That must not end it before the folders are opened.
$SIG{PIPE} = "IGNORE";
my $parent = getppid;
sub going { die "Going back was stopped.\n" if getppid != $parent }

# Replacing one name of a file changes the change time of its other names, and nothing else.
my %twins;
for (keys %seen) { my @s = split / /, $seen{$_}; push @{$twins{$s[0]}}, $_ if $s[5] > 1 }
sub lasting { join " ", (split / /, $_[0])[0, 1, 2, 4] }
sub replaced {
  for (@{$twins{(split / /, $_[0])[0]} // []}) {
    my $is = sig($_);
    $seen{$_} = $is if defined $is && defined $seen{$_} && lasting($is) eq lasting($seen{$_});
  }
}
for my $path (records("delete")) {
  going();
  my $is = sig($path);
  stop($path) unless defined $is && defined $seen{$path} && unchanged($is, $seen{$path});
  unlink $path or die "Cannot remove $path.\n";
  delete $seen{$path};
  replaced($is);
}
my %emptied = map { $_ => 1 } map { parents($_) } records("delete");
rmdir $_ for sort { $b cmp $a } keys %emptied;
for (records("aliases")) { delete $seen{$_} unless defined sig($_) }

sub clear { my $at = shift; opendir my $d, $at or return; my @in = grep { $_ ne "." && $_ ne ".." } readdir $d; closedir $d;
  clear("$at/$_") for grep { -d "$at/$_" && !-l "$at/$_" } @in; rmdir $at }

open my $blobs, "<:raw", "$tmp/blobs" or die "Cannot read the checkpoint.\n";
my $count = 0;
for my $entry (records("entries")) {
  going();
  my ($about, $path) = split /\t/, $entry, 2;
  my ($mode) = split / /, $about;
  my $size;
  { local $/ = "\n"; my $header = <$blobs>; ($size) = $header =~ / blob (\d+)$/ or die "The checkpoint lacks $path.\n"; }
  for my $above (parents($path)) {
    next if -d $above && !-l $above;
    mkdir $above, 0700 or die "Cannot make the folder $above.\n";
    $made{$above} = 1;
  }
  clear($path) if -d $path && !-l $path;
  my $data = "";
  while (length($data) < $size) { read($blobs, $data, $size - length($data), length($data)) or die "Cannot read the checkpoint.\n" }
  read $blobs, my $newline, 1;
  my ($beside) = $path =~ m{^(.*/)?};
  my $new = ($beside // "") . ".command-chair-new.$$." . $count++;
  my $expected = $seen{$path};
  if ($mode eq "120000") {
    # A link takes its mode from the mask, where the system keeps one.
    my $mask = umask;
    umask(0777 & ~oct($perms{$path})) if defined $perms{$path};
    my $ok = symlink $data, defined $expected ? $new : $path;
    umask $mask;
    stop($path) unless $ok;
  } else {
    sysopen my $file, $new, O_WRONLY | O_CREAT | O_EXCL, 0600 or die "Cannot write beside $path.\n";
    binmode $file;
    unless ((print $file $data) && chmod(defined $perms{$path} ? oct($perms{$path}) : 0666 & ~umask, $file) && close $file) {
      unlink $new; die "Cannot write $path.\n";
    }
  }
  if (defined $expected) {
    my $is = sig($path);
    unless (defined $is && unchanged($is, $expected)) { unlink $new; stop($path) }
    rename $new, $path or do { unlink $new; die "Cannot replace $path.\n" };
    replaced($expected);
  } elsif ($mode ne "120000") {
    # Linking fails rather than writing over a newcomer.
    if (link $new, $path) { unlink $new }
    elsif (lstat $path) { unlink $new; stop($path) }
    else { rename $new, $path or die "Cannot write $path.\n" }
  }
}
PL
`;
