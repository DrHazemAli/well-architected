# Archive format limits

This reference explains the fields `scripts/archive_guard.py` reads and why each policy limit
exists. It is about parsing and refusal, not about building a compressor. The guard never calls an
extractor and never writes a member.

## Contents

- Read headers, not payloads
- ZIP
- TAR
- gzip (RFC 1952)
- bzip2 and xz
- Policy limits
- Standards mapping
- Review questions

## Read headers, not payloads

An archive is a container with metadata. ZIP has a central directory; tar has a 512-byte header
per member; gzip, bzip2 and xz have stream headers and trailers. The metadata is enough to reject
most hostile input before a single output file exists. Treat the metadata as untrusted too: a
declared size can be smaller than the bytes a decoder produces, so keep an absolute output cap in
the extractor as a second boundary.

## ZIP

A ZIP file starts with a local file header (`PK\x03\x04`) and ends with an end-of-central-directory
record. Each central-directory entry carries the member name, compressed and uncompressed sizes,
the general-purpose bit flag and external attributes. The guard reads those fields through
Python's `zipfile` module without extracting.

| Field | Why it matters |
|---|---|
| Member name | Reject absolute names, `..` components, NUL bytes and duplicates |
| Compressed and uncompressed size | Compute the expansion ratio and the declared total |
| General-purpose bit 0 | Entry content is encrypted; names and sizes stay readable and are counted |
| External attributes | Unix mode can mark a member as a symlink (`S_IFLNK`) |
| Entry count | A small file can contain a very large number of members |

Classic ZIP stores sizes and offsets in 32-bit fields. The format overflows at 4 GiB per member or
archive and at 65,535 entries; ZIP64 adds 64-bit fields. If your reader does not implement ZIP64,
reject an archive that needs it instead of guessing. The PKWARE APPNOTE defines the local header,
central directory, compression methods and ZIP64 structures.

Compression ratio is a heuristic because the declared sizes are attacker-controlled. A ratio above
the policy limit is a reason to refuse, not proof that a smaller archive is safe. Pair the ratio
with an absolute byte limit and an entry limit.

## TAR

A tar archive is a sequence of 512-byte headers and data blocks. The header carries the member
name, size, type flag and link name. `ustar` appears at offset 257 in a POSIX tar header. PAX and
GNU extensions add long names and extra metadata.

| Type flag | Meaning | Guard action |
|---|---|---|
| `0` or NUL | Regular file | Count and add its declared size |
| `1` | Hardlink | Reject; the target can be outside the root |
| `2` | Symlink | Reject; the guard has no allowlist |
| `3`, `4` | Character or block device | Reject as a special file |
| `6` | FIFO | Reject as a special file |

A `.tar.gz`, `.tgz`, `.tar.bz2`, `.tbz2`, `.tar.xz` or `.txz` file is a tar stream inside a
compression stream. The guard tries to read it as tar first; if that fails, it treats the file as a
single compressed stream. The ratio uses the compressed file size against the sum of member sizes.

## gzip (RFC 1952)

RFC 1952 defines the gzip compressed data format: a 10-byte header, optional extra fields, an
optional original file name (`FNAME`), the DEFLATE payload and a trailer with CRC-32 and `ISIZE`.
`ISIZE` is the uncompressed size modulo 2^32, so it is not a reliable total for large streams.

A gzip file can be a single stream or a concatenated set of members. It can also be a tar stream.
The guard checks `FNAME` for traversal because a careless extractor may use it as an output name,
then decompresses in bounded chunks to measure the real output. A `.gz` file with no tar header is
one logical member.

## bzip2 and xz

bzip2 streams start with `BZh`; xz streams start with the six-byte `\xfd7zXZ\x00` magic. Neither
format stores a dependable member path in the stream header, so the guard treats the file as one
stream and applies the same byte and ratio limits. A `.bz2` or `.xz` file that contains a tar is
handled by the tar path first.

## Policy limits

| Limit | Default | Rationale |
|---|---:|---|
| Expansion ratio | 100 | Stops high-amplification input before decode |
| Total uncompressed | 20 MB | Caps the absolute output regardless of ratio |
| Entry count | 1,000 | Stops many-small-file and inode exhaustion |
| Nested archives | reject | An archive inside an archive repeats every risk; recursion is a separate, isolated job |
| Duplicate names | reject | Prevents overwrite races between members |
| Symlinks and hardlinks | reject | Prevents writes and reads outside the root |
| Encrypted entries | reject for inspection | Forces decryption into an isolated job |

Raise a limit only as a reviewed decision for a known producer, and keep the isolated extractor’s
own byte cap. A raised ratio limit does not make an archive trustworthy.

## Standards mapping

- CWE-22 names path traversal through a restricted directory; the guard rejects absolute names and
  `..` components.
- CWE-409 names improper handling of highly compressed data; the guard gates ratio and total size.
- CWE-400 names uncontrolled resource consumption; the guard gates entry count and total bytes.
- OWASP ASVS 5.0 V5.2.3 requires checks against maximum uncompressed size and maximum number of
  files before uncompressing. V5.2.5 rejects symlinks unless specifically required. V5.3.3 says
  decompression must ignore user-provided path information to prevent zip slip.
- The OWASP File Upload Cheat Sheet says to store files outside the webroot and has explicit
  Filename Safety and Content-Type Validation sections.

## Review questions

1. Is the format detected from magic bytes rather than the filename or `Content-Type`?
2. Are absolute names, `..`, NUL bytes and duplicates rejected before any write?
3. Are symlinks and hardlinks rejected, or covered by an explicit allowlist?
4. Are entry count, total bytes and ratio capped on the worker that will extract?
5. Is nesting rejected, or does a separate recursive job apply the same policy at every level?
6. Does extraction run in ephemeral scratch with no host mounts and a hard size limit?
7. Is the guard report retained with the request ID and the policy version?
