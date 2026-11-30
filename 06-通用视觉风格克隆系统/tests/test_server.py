import base64
import hashlib
import json
import re
import threading
import unittest
import urllib.error
import urllib.request

from server import DIMENSIONS, ROOT, OpenAI, StudioError, StudioServer

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aENsAAAAASUVORK5CYII=")
REFERENCE = "data:image/png;base64," + base64.b64encode(PNG).decode("ascii")


def example():
    source = (ROOT / "style-clone-studio.html").read_text(encoding="utf-8")
    return json.loads(re.search(r"const SOLAR_TERM_PROFILE = (.*?);\n", source, re.DOTALL).group(1))


class TestProvider(OpenAI):
    def request(self, route, body, content_type="application/json"):
        assert self.key == "sk-test-only"
        if route == "/responses":
            request = json.loads(body)
            assert request["store"] is False
            content = request["input"][0]["content"]
            assert content[1]["image_url"].startswith("data:image/")
            properties = request["text"]["format"]["schema"]["properties"]
            assert properties["locks"]["items"]["properties"]["dimension"]["enum"] == DIMENSIONS
            profile = example()
            del profile["sources"]
            return {"status": "completed", "output": [{"type": "message",
                    "content": [{"type": "output_text", "text": json.dumps(profile)}]}]}
        if route == "/images/edits":
            assert content_type.startswith("multipart/form-data; boundary=")
            assert b'name="image[]"' in body
        elif route == "/images/generations":
            options = json.loads(body)
            assert options["size"] == "1024x1024"
            if "出错" in options["prompt"]:
                raise StudioError("模型服务暂时不可用，请稍后手动重试。", 502)
            assert "image" not in options
        else:
            raise AssertionError(route)
        return {"data": [{"b64_json": base64.b64encode(PNG).decode("ascii")}]}


class LocalAppTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = StudioServer(provider_factory=TestProvider)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def setUp(self):
        self.server.api_key = ""

    def call(self, route, data=None, origin=None, token=None):
        request = urllib.request.Request(
            self.server.origin + "/api/" + route, data=json.dumps(data or {}).encode("utf-8"),
            headers={"Content-Type": "application/json", "Origin": self.server.origin if origin is None else origin,
                     "X-Style-Studio": self.server.token if token is None else token},
        )
        try:
            response = urllib.request.urlopen(request, timeout=3)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            return response.code, json.load(response)

    def connect(self):
        self.assertEqual((200, {"configured": True}), self.call("connect", {"key": "sk-test-only"}))

    def test_page_and_scripts_serve(self):
        for path in ("/", "/studio.js", "/profile.js"):
            with self.subTest(path=path), urllib.request.urlopen(self.server.origin + path, timeout=3) as reply:
                self.assertEqual(200, reply.status)
                if path == "/":
                    self.assertIn(self.server.token.encode(), reply.read())

    def test_foreign_origin_and_missing_token_are_rejected(self):
        self.assertEqual(403, self.call("status", origin="https://outside.invalid")[0])
        self.assertEqual(403, self.call("status", token="")[0])

    def test_model_calls_require_key(self):
        self.assertEqual(401, self.call("extract")[0])

    def test_connections(self):
        self.assertEqual(400, self.call("connect", {"key": "invalid key"})[0])
        self.connect()
        self.assertTrue(self.call("status")[1]["configured"])
        self.assertEqual({"configured": False}, self.call("disconnect")[1])
        self.assertNotIn("sk-test-only", json.dumps(self.call("status")[1]))

    def test_extraction_has_the_source_digest(self):
        self.connect()
        code, result = self.call("extract", {"prompt": "视觉规则", "images": [REFERENCE]})
        self.assertEqual(200, code)
        profile = result["profile"]
        self.assertEqual(DIMENSIONS, [item["dimension"] for item in profile["locks"]])
        self.assertEqual(hashlib.sha256(PNG).hexdigest(), profile["sources"][0]["sha256"])

    def test_generation_with_or_without_reference(self):
        self.connect()
        for images in ([], [REFERENCE]):
            code, result = self.call("generate", {"prompt": "秋分", "size": "1024x1024", "images": images})
            self.assertEqual(200, code)
            self.assertEqual(PNG, base64.b64decode(result["png"]))

    def test_reject_bad_images_and_sizes(self):
        self.connect()
        self.assertEqual(400, self.call("extract", {"prompt": "格式", "images": ["data:image/png;base64,AA=="]})[0])
        self.assertEqual(400, self.call("generate", {"prompt": "尺寸", "size": "87x40"})[0])

    def test_upstream_error_unlocks_generation(self):
        self.connect()
        code, result = self.call("generate", {"prompt": "出错", "size": "1024x1024"})
        self.assertEqual(502, code)
        self.assertIn("服务暂时不可用", result["error"])
        self.assertEqual(200, self.call("generate", {"prompt": "重试", "size": "1024x1024"})[0])


if __name__ == "__main__":
    unittest.main()
