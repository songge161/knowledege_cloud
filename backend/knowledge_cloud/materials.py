"""Extract readable text from local files and public web pages."""

import ipaddress
import socket
from html.parser import HTMLParser
from http.client import HTTPConnection, HTTPSConnection
from io import BytesIO
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from xml.etree import ElementTree
from zipfile import ZipFile

from pypdf import PdfReader

MAX_FILE = 10 * 1024 * 1024
MAX_PAGE = 2 * 1024 * 1024
MAX_TEXT = 2_000_000


class PageText(HTMLParser):
    hidden_tags = frozenset({"script", "style", "noscript", "template", "svg"})
    blocks = frozenset({"br", "p", "div", "tr", "li", "article", "h1", "h2", "h3"})

    def __init__(self):
        super().__init__()
        self.hidden = []
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag in self.hidden_tags:
            self.hidden.append(tag)
        elif not self.hidden and tag in self.blocks:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if self.hidden and self.hidden[-1] == tag:
            self.hidden.pop()

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def read_upload(filename: str, data: bytes) -> str:
    extension = Path(filename).suffix.lower()
    if extension == ".pdf":
        pdf = PdfReader(BytesIO(data))
        if pdf.is_encrypted:
            raise ValueError("暂不支持加密的 PDF。")
        if len(pdf.pages) > 300:
            raise ValueError("请将 PDF 拆成 300 页以内的文件。")
        text = "\n\n".join(page.extract_text() or "" for page in pdf.pages)
    elif extension == ".docx":
        with ZipFile(BytesIO(data)) as archive:
            file = archive.getinfo("word/document.xml")
            if file.file_size > MAX_FILE:
                raise ValueError("Word 文档正文过大。")
            root = ElementTree.fromstring(archive.read(file))
            text = "\n".join(
                "".join(node.itertext()) for node in root.findall(".//{*}p")
            )
    elif extension in {".md", ".txt", ".markdown", ".csv", ".json", ".tsv", ".log"}:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("gb18030")
    else:
        raise ValueError("请选择 TXT、Markdown、CSV、JSON、PDF 或 DOCX。")
    return checked_text(text)


def checked_text(text):
    text = text.strip()
    if not text:
        raise ValueError("没有可提取的文字。")
    if len(text) > MAX_TEXT:
        raise ValueError("资料正文过长，请拆分后导入。")
    return text


def read_page(url: str) -> str:
    for _ in range(4):
        target = urlsplit(url)
        scheme, host = target.scheme, target.hostname
        if (
            scheme not in ("http", "https")
            or not host
            or target.username
            or target.password
        ):
            raise ValueError("请输入公开的 HTTP 或 HTTPS 网页。")
        port = target.port or (443 if scheme == "https" else 80)
        if port != (443 if scheme == "https" else 80):
            raise ValueError("网页导入只支持标准 HTTP 和 HTTPS 端口。")
        addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        ips = [address[4][0] for address in addresses]
        if not ips or any(not ipaddress.ip_address(ip).is_global for ip in ips):
            raise ValueError("网页导入只支持公共地址。")
        client = HTTPSConnection if scheme == "https" else HTTPConnection
        conn = client(host, port, timeout=10)
        # Pin the verified address while keeping the original Host and TLS name.
        conn._create_connection = (
            lambda _, timeout, source, ip=ips[0], target_port=port: (
                socket.create_connection(
                    (ip, target_port),
                    timeout,
                    source,
                )
            )
        )
        try:
            path = (target.path or "/") + ("?" + target.query if target.query else "")
            conn.request(
                "GET",
                path,
                headers={
                    "User-Agent": "HomeCC Knowledge Cloud",
                    "Accept": "text/html,text/plain",
                },
            )
            response = conn.getresponse()
            if response.status in {301, 302, 303, 307, 308}:
                location = response.getheader("Location")
                if not location:
                    break
                url = urljoin(url, location)
                continue
            if response.status != 200:
                raise ValueError(f"网页请求失败（{response.status}）。")
            mime = response.headers.get_content_type()
            if mime not in {"text/plain", "text/html", "application/xhtml+xml"}:
                raise ValueError("链接不是可提取正文的网页。")
            data = response.read(MAX_PAGE + 1)
            if len(data) > MAX_PAGE:
                raise ValueError("网页过大，请粘贴所需段落。")
            encoding = response.headers.get_content_charset() or "utf-8"
            text = data.decode(encoding, errors="replace")
        finally:
            conn.close()
        if mime != "text/plain":
            parser = PageText()
            parser.feed(text)
            text = "".join(parser.parts)
        return checked_text(text)
    raise ValueError("网页重定向次数过多。")
